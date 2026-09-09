import fs, { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { xz } from '@napi-rs/lzma';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decompressZstandardBuffer,
  readFileBuffer,
  readInput,
  readRawInputBuffer,
  readRawInputStream,
} from '@adapters/io';
import { compressedInputError } from '@adapters/io/compression';

import { fixturePath, repoRoot } from '../helpers/run-command.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('compressed input', () => {
  it('normalizes non-Error decompression failures', () => {
    expect(compressedInputError('decoder failed', 'input.csv')).toEqual(
      new Error('decoder failed'),
    );
  });

  it('normalizes directory errors at the compression boundary', () => {
    const error = Object.assign(new Error('directory'), { code: 'EISDIR' });
    expect(compressedInputError(error, 'input.csv')).toMatchObject({
      message: "IsADirectoryError: [Errno 21] Is a directory: 'input.csv'",
      cause: error,
    });
  });

  it('reports a gzip path that is a directory', async () => {
    const directory = await temporaryDirectory();
    await mkdir(join(directory, 'broken.gz'));
    await expect(collect(readRawInputStream('broken.gz', { cwd: directory }))).rejects.toThrow(
      "IsADirectoryError: [Errno 21] Is a directory: 'broken.gz'",
    );
  });

  it('decompresses xz without a system executable', async () => {
    await expect(readInput(fixturePath('dummy.csv.xz'), { cwd: repoRoot })).resolves.toBe(
      'a,b,c\n1,2,3\n',
    );
  });

  it('rejects buffered Bzip2 input', async () => {
    await expect(readInput(fixturePath('dummy.csv.bz2'), { cwd: repoRoot })).rejects.toThrow(
      'UnsupportedCompressionError: Bzip2 input is not supported',
    );
  });

  it('decompresses generated xz input', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-codec-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'input.csv.xz');
    await writeFile(path, await xz.compress(Buffer.from('a,b\n1,2\n')));

    await expect(readInput(path, { cwd: directory })).resolves.toBe('a,b\n1,2\n');
  });

  it('rejects streaming Bzip2 input', async () => {
    await expect(
      collect(readRawInputStream(fixturePath('dummy.csv.bz2'), { cwd: repoRoot })),
    ).rejects.toThrow('UnsupportedCompressionError: Bzip2 input is not supported');
  });

  it.each([
    ['gzip', 'dummy.csv.gz'],
    ['xz', 'dummy.csv.xz'],
  ])('exposes decompressed %s chunks to streaming commands', async (_format, fixture) => {
    await expect(
      collect(readRawInputStream(fixturePath(fixture), { cwd: repoRoot })),
    ).resolves.toEqual(Buffer.from('a,b,c\n1,2,3\n'));
  });

  it('preserves compressed NUL bytes when raw decoding requests them', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'input.fixed.gz');
    const input = Buffer.from([0x41, 0x00, 0x42, 0x00, 0x0a, 0x00]);
    await writeFile(path, gzipSync(input));

    await expect(collect(readRawInputStream(path, { cwd: directory }))).resolves.toEqual(
      Buffer.from([0x41, 0x42, 0x0a]),
    );
    await expect(
      collect(readRawInputStream(path, { cwd: directory, stripNullBytes: false })),
    ).resolves.toEqual(input);
  });

  it('streams an independently encoded standard Zstandard frame', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'input.csv.zstd');
    const encoded = await readFile(fixturePath('dummy.csv.zst.base64'), 'utf8');
    await writeFile(path, Buffer.from(encoded.trim(), 'base64'));

    await expect(collect(readRawInputStream(path, { cwd: directory }))).resolves.toEqual(
      Buffer.from('a,b,c\n1,2,3\n'),
    );
  });

  it('decompresses an independently encoded standard Zstandard frame', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'input.csv.zst');
    const encoded = await readFile(fixturePath('dummy.csv.zst.base64'), 'utf8');
    const compressed = Buffer.from(encoded.trim(), 'base64');
    await writeFile(path, compressed);

    await expect(readInput(path, { cwd: directory })).resolves.toBe('a,b,c\n1,2,3\n');
    await expect(decompressZstandardBuffer(compressed, null)).resolves.toEqual(
      Buffer.from('a,b,c\n1,2,3\n'),
    );
  });

  it('uses an injected Node Zstandard decoder', async () => {
    const expected = Buffer.from('a,b\n1,2\n');
    const decoder = (
      _input: Uint8Array,
      callback: (error: Error | null, output: Buffer) => void,
    ): void => {
      callback(null, expected);
    };

    await expect(decompressZstandardBuffer(Buffer.from('compressed'), decoder)).resolves.toEqual(
      expected,
    );
  });

  it.each([
    ['broken.csv.xz', 'LZMAError: Input format not supported by decoder'],
    ['broken.csv.zst', 'ZstdError: Invalid data stream'],
    ['broken.csv.zstd', 'ZstdError: Invalid data stream'],
  ])('normalizes invalid compressed input errors for %s', async (name, message) => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, name), 'not compressed');

    await expect(readInput(name, { cwd: directory })).rejects.toThrow(message);
  });

  it('rejects Bzip2 paths before file I/O', async () => {
    await expect(readInput('missing.csv.bz2', { cwd: repoRoot })).rejects.toThrow(
      'UnsupportedCompressionError: Bzip2 input is not supported',
    );
  });

  it.each([
    [Buffer.from([0x41]), "b'A'"],
    [Buffer.from([0x41, 0x00]), "b'A\\x00'"],
    [Buffer.from([0x5c, 0x27]), "b'\\\\\\''"],
  ])('formats invalid gzip magic deterministically: %#', async (input, literal) => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'broken.csv.gz');
    await writeFile(path, input);

    await expect(readInput(path, { cwd: directory })).rejects.toThrow(
      `BadGzipFile: Not a gzipped file (${literal})`,
    );
  });

  it('accepts an empty gzip stream', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'empty.csv.gz');
    await writeFile(path, Buffer.alloc(0));

    await expect(readInput(path, { cwd: directory })).resolves.toBe('');
    await expect(collect(readRawInputStream(path, { cwd: directory }))).resolves.toEqual(
      Buffer.alloc(0),
    );
  });

  it('normalizes invalid streaming gzip input', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'broken.csv.gz');
    await writeFile(path, 'no');

    await expect(collect(readRawInputStream(path, { cwd: directory }))).rejects.toThrow(
      "BadGzipFile: Not a gzipped file (b'no')",
    );
  });

  it('reports corrupt gzip data after a valid magic prefix', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'broken.csv.gz');
    await writeFile(path, Buffer.from([0x1f, 0x8b, 0x00]));

    await expect(readInput(path, { cwd: directory })).rejects.toThrow(/^BadGzipFile: /);
  });
});

describe('raw input sources', () => {
  it.each([
    ['stdinBuffer', { stdinBuffer: Buffer.from('buffer') }, 'buffer'],
    ['stdin text', { stdin: 'text' }, 'text'],
    ['stream callback', { readStdinStream: () => chunks('stream') }, 'stream'],
    ['buffer callback', { readStdinBuffer: async () => Buffer.from('callback') }, 'callback'],
    ['text callback', { readStdin: async () => 'callback text' }, 'callback text'],
    ['empty fallback', {}, ''],
  ])('streams %s', async (_name, source, expected) => {
    await expect(collect(readRawInputStream('-', { cwd: repoRoot, ...source }))).resolves.toEqual(
      Buffer.from(expected),
    );
  });

  it('prioritizes explicit stdin values over callbacks', async () => {
    await expect(
      collect(
        readRawInputStream(undefined, {
          cwd: repoRoot,
          stdinBuffer: Buffer.from('explicit'),
          stdin: 'ignored',
          readStdinBuffer: async () => Buffer.from('ignored'),
          readStdin: async () => 'ignored',
        }),
      ),
    ).resolves.toEqual(Buffer.from('explicit'));
  });

  it.each([
    ['explicit buffer', { stdinBuffer: Buffer.from('buffer') }, 'buffer'],
    ['buffer callback', { readStdinBuffer: async () => Buffer.from('callback') }, 'callback'],
    ['explicit text', { stdin: 'text' }, 'text'],
    ['text callback', { readStdin: async () => 'callback text' }, 'callback text'],
    ['empty fallback', {}, ''],
  ])('buffers %s', async (_name, source, expected) => {
    await expect(readRawInputBuffer(undefined, { cwd: repoRoot, ...source })).resolves.toEqual(
      Buffer.from(expected),
    );
  });

  it('reads relative and absolute file paths', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'input.csv');
    await writeFile(path, 'a,b\n');

    await expect(readRawInputBuffer('input.csv', { cwd: directory })).resolves.toEqual(
      Buffer.from('a,b\n'),
    );
    await expect(readRawInputBuffer(path, { cwd: '/unused' })).resolves.toEqual(
      Buffer.from('a,b\n'),
    );
    await expect(collect(readRawInputStream('input.csv', { cwd: directory }))).resolves.toEqual(
      Buffer.from('a,b\n'),
    );
  });

  it('strips null bytes from file streams', async () => {
    const directory = await temporaryDirectory();
    await writeFile(join(directory, 'input.csv'), Buffer.from('a\0,b\n1,2\0\n'));

    await expect(collect(readRawInputStream('input.csv', { cwd: directory }))).resolves.toEqual(
      Buffer.from('a,b\n1,2\n'),
    );
  });

  it('can preserve file NUL bytes for decoding multibyte text', async () => {
    const directory = await temporaryDirectory();
    const input = Buffer.from([0x41, 0x00, 0x42, 0x00, 0x0a, 0x00]);
    await writeFile(join(directory, 'input.fixed'), input);

    await expect(
      collect(
        readRawInputStream('input.fixed', {
          cwd: directory,
          stripNullBytes: false,
        }),
      ),
    ).resolves.toEqual(input);
  });
});

describe('input decoding', () => {
  it('removes a UTF-8 BOM from pre-decoded stdin', async () => {
    await expect(readInput('-', { cwd: repoRoot, stdin: '\uFEFFa,b\n' })).resolves.toBe('a,b\n');
  });

  it('handles BOMs for UTF-8 codec aliases', async () => {
    const input = Buffer.from([0xef, 0xbb, 0xbf, 0x41]);

    for (const encoding of ['utf-8', 'utf8', 'utf_8', 'u8', 'UTF', 'cp65001']) {
      await expect(readInput('-', { cwd: repoRoot, stdinBuffer: input, encoding })).resolves.toBe(
        '\uFEFFA',
      );
    }
    await expect(
      readInput('-', { cwd: repoRoot, stdin: '\uFEFFA', encoding: 'utf-8' }),
    ).resolves.toBe('\uFEFFA');

    for (const encoding of ['utf-8-sig', 'utf_8_sig', 'utf 8 sig']) {
      await expect(readInput('-', { cwd: repoRoot, stdinBuffer: input, encoding })).resolves.toBe(
        'A',
      );
    }
    await expect(
      readInput('-', { cwd: repoRoot, stdinBuffer: input, encoding: 'utf8-sig' }),
    ).rejects.toThrow('LookupError: unknown encoding: utf8-sig');
  });

  it('decodes UTF-8, UTF-16LE, UTF-16BE, and legacy encodings', async () => {
    await expect(
      readInput('-', { cwd: repoRoot, stdinBuffer: Buffer.from('café'), encoding: 'utf8' }),
    ).resolves.toBe('café');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xff, 0xfe, 0x41, 0x00]),
        encoding: 'utf-16',
      }),
    ).resolves.toBe('A');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x00, 0x41]),
        encoding: 'utf-16be',
      }),
    ).resolves.toBe('A');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xfe, 0xff, 0x00, 0x41]),
        encoding: 'utf-16',
      }),
    ).resolves.toBe('A');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x63, 0x61, 0x66, 0xe9]),
        encoding: 'windows-1252',
      }),
    ).resolves.toBe('café');
  });

  it('preserves BOM code points for explicit-endian UTF-16 decoders', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xff, 0xfe, 0x41, 0x00]),
        encoding: 'utf-16le',
      }),
    ).resolves.toBe('\uFEFFA');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xfe, 0xff, 0x00, 0x41]),
        encoding: 'utf-16be',
      }),
    ).resolves.toBe('\uFEFFA');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdin: '\uFEFFA',
        encoding: 'utf-16le',
      }),
    ).resolves.toBe('\uFEFFA');
  });

  it('decodes raw callback bytes before a lossy UTF-8 text fallback', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        readStdinBuffer: async () => Buffer.from([0x63, 0x61, 0x66, 0xe9]),
        readStdin: async () => 'caf�',
        encoding: 'windows-1252',
      }),
    ).resolves.toBe('café');
  });

  it('prefers an explicit raw stdin buffer when pre-decoded text is also present', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdin: 'caf�',
        stdinBuffer: Buffer.from([0x63, 0x61, 0x66, 0xe9]),
        encoding: 'windows-1252',
      }),
    ).resolves.toBe('café');
  });

  it('rejects malformed legacy input but accepts valid replacement characters', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x81]),
        encoding: 'windows-1252',
      }),
    ).rejects.toThrow('Your file is not "windows-1252" encoded.');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x81]),
        encoding: 'shift_jis',
      }),
    ).rejects.toThrow('Your file is not "shift_jis" encoded.');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xfd, 0xff, 0x00, 0x00]),
        encoding: 'utf-32le',
      }),
    ).resolves.toBe('�');
  });

  it('validates strict ASCII and GBK byte sequences', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from('ASCII'),
        encoding: 'ascii',
      }),
    ).resolves.toBe('ASCII');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x80]),
        encoding: 'ascii',
      }),
    ).rejects.toThrow('Your file is not "ascii" encoded.');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xd6, 0xd0]),
        encoding: 'gbk',
      }),
    ).resolves.toBe('中');
    await expect(
      readInput('-', { cwd: repoRoot, stdinBuffer: Buffer.from('ASCII'), encoding: 'gbk' }),
    ).resolves.toBe('ASCII');

    for (const bytes of [
      [0x80, 0x40],
      [0xff, 0x40],
      [0x81],
      [0x81, 0x3f],
      [0x81, 0xff],
      [0x81, 0x7f],
    ]) {
      await expect(
        readInput('-', {
          cwd: repoRoot,
          stdinBuffer: Buffer.from(bytes),
          encoding: 'gbk',
        }),
      ).rejects.toThrow('Your file is not "gbk" encoded.');
    }
  });

  it('accepts an empty generic UTF-16 stream', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.alloc(0),
        encoding: 'utf-16',
      }),
    ).resolves.toBe('');
  });

  it('rejects unknown and malformed encodings with actionable errors', async () => {
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from('a'),
        encoding: 'not-an-encoding',
      }),
    ).rejects.toThrow('LookupError: unknown encoding: not-an-encoding');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0xff]),
        encoding: 'utf-8',
      }),
    ).rejects.toThrow('Your file is not "utf-8" encoded.');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x00]),
        encoding: 'utf-16be',
      }),
    ).rejects.toThrow('Your file is not "utf-16be" encoded.');
    await expect(
      readInput('-', {
        cwd: repoRoot,
        stdinBuffer: Buffer.from([0x41, 0x00]),
        encoding: 'utf-16',
      }),
    ).rejects.toThrow('Your file is not "utf-16" encoded.');
  });

  it('strips BOM and null bytes from decoded files', async () => {
    const directory = await temporaryDirectory();
    await writeFile(
      join(directory, 'input.csv'),
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\0,b\n')]),
    );

    await expect(readInput('input.csv', { cwd: directory })).resolves.toBe('a,b\n');
  });
});

describe('input file errors', () => {
  it('uses stable missing-file and directory errors', async () => {
    const directory = await temporaryDirectory();
    await mkdir(join(directory, 'folder'));

    await expect(readFileBuffer(join(directory, 'missing.csv'), 'missing.csv')).rejects.toThrow(
      "FileNotFoundError: [Errno 2] No such file or directory: 'missing.csv'",
    );
    await expect(readFileBuffer(join(directory, 'folder'), 'folder')).rejects.toThrow(
      "IsADirectoryError: [Errno 21] Is a directory: 'folder'",
    );
    await expect(collect(readRawInputStream('missing.csv', { cwd: directory }))).rejects.toThrow(
      "FileNotFoundError: [Errno 2] No such file or directory: 'missing.csv'",
    );
    await expect(collect(readRawInputStream('missing.csv.gz', { cwd: directory }))).rejects.toThrow(
      "FileNotFoundError: [Errno 2] No such file or directory: 'missing.csv.gz'",
    );
  });

  it.each(['EACCES', 'EIO', 'ENOTDIR'])(
    'preserves the original %s file read error',
    async (code) => {
      const failure = Object.assign(new Error('file read failed'), { code });
      vi.spyOn(fs, 'readFile').mockRejectedValueOnce(failure);
      syncBuiltinESMExports();

      await expect(readFileBuffer('input.csv', 'input.csv')).rejects.toBe(failure);
    },
  );

  it('normalizes non-Error file read failures', async () => {
    vi.spyOn(fs, 'readFile').mockRejectedValueOnce('file read failed');
    syncBuiltinESMExports();

    await expect(readFileBuffer('input.csv', 'input.csv')).rejects.toEqual(
      new Error('file read failed'),
    );
  });

  it('reads gzip buffers produced by the platform compressor', async () => {
    const directory = await temporaryDirectory();
    const path = join(directory, 'input.csv.gz');
    await writeFile(path, gzipSync('a,b\n1,2\n'));

    await expect(readInput(path, { cwd: directory })).resolves.toBe('a,b\n1,2\n');
  });
});

const temporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-codec-'));
  temporaryDirectories.push(directory);
  return directory;
};

async function* chunks(value: string): AsyncIterable<Uint8Array> {
  const middle = Math.floor(value.length / 2);
  yield Buffer.from(value.slice(0, middle));
  yield Buffer.from(value.slice(middle));
}

const collect = async (input: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const output: Uint8Array[] = [];
  for await (const chunk of input) output.push(chunk);
  return Buffer.concat(output);
};
