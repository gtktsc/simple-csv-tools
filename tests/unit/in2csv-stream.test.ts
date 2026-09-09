import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it } from 'vitest';

import { in2csv, in2csvStream } from '@cli/commands/in2csv';
import { collectCliStreamResult } from '@cli/run';

import { fixturePath, runCommand } from '../helpers/run-command.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('in2csvStream', () => {
  it.each([
    ['headers', ['--format', 'csv', '--no-inference', '-y', '0'], 'a,b\n1,2\n3,\n'],
    [
      'generated headers',
      ['--format', 'csv', '--no-inference', '-y', '0', '-H', '-l'],
      '1,2\n3,4\n',
    ],
  ])('matches buffered CSV output with %s', async (_name, argv, stdin) => {
    const context = { cwd: process.cwd(), env: {}, stdin };
    const [buffered, streamed] = await Promise.all([
      runCommand(in2csv, argv, context),
      collectCliStreamResult(in2csvStream(argv, context)),
    ]);
    expect(streamed).toEqual(buffered);
  });

  it('emits output before stdin completes', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* stdin(): AsyncIterable<Uint8Array> {
      yield Buffer.from('a,b\n1,2\n');
      await gate;
      yield Buffer.from('3,4\n');
    }
    const result = in2csvStream(['--format', 'csv', '--no-inference', '-y', '0'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: stdin,
    });
    const iterator = result.stdout[Symbol.asyncIterator]();
    const first = await Promise.race([
      iterator.next(),
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => {
          reject(new Error('stream did not emit early'));
        }, 500);
      }),
    ]);
    expect(first.done).toBe(false);
    expect(Buffer.from(first.value as Uint8Array).toString()).toContain('a,b');
    release();
    while (!(await iterator.next()).done) {
      // Drain the output so the parser and stringifier can close.
    }
    expect(await result.exitCode).toBe(0);
  });

  it('streams fixed-width input before stdin completes and ignores --linenumbers', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    async function* stdin(): AsyncIterable<Uint8Array> {
      yield Buffer.from('Alice030\n');
      await gate;
      yield Buffer.from('Bob  041\n');
    }
    const result = in2csvStream(
      ['--format', 'fixed', '--schema', fixturePath('fixed_schema.csv'), '--linenumbers'],
      {
        cwd: process.cwd(),
        env: {},
        readStdin: async () => {
          await gate;
          return 'Alice030\nBob  041\n';
        },
        readStdinStream: stdin,
      },
    );
    const iterator = result.stdout[Symbol.asyncIterator]();

    try {
      const header = await Promise.race([
        iterator.next(),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('fixed-width stream did not emit early'));
          }, 500);
        }),
      ]);
      expect(header).toEqual({ done: false, value: 'name,age\n' });
      expect(await iterator.next()).toEqual({ done: false, value: 'Alice,030\n' });
    } finally {
      release();
    }

    expect(await iterator.next()).toEqual({ done: false, value: 'Bob,041\n' });
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(await result.exitCode).toBe(0);
  });

  it('uses strict incremental decoding for fixed-width streams', async () => {
    const result = in2csvStream(
      ['--format', 'fixed', '--schema', fixturePath('fixed_schema.csv'), '--encoding', 'utf-8'],
      {
        cwd: process.cwd(),
        env: {},
        stdinBuffer: Buffer.from([0xff, 0x0a]),
      },
    );
    const iterator = result.stdout[Symbol.asyncIterator]();

    expect(await iterator.next()).toEqual({ done: false, value: 'name,age\n' });
    await expect(iterator.next()).rejects.toThrow(
      'Your file is not "utf-8" encoded. Please specify the correct encoding with the --encoding flag.',
    );
  });

  it('normalizes fixed-width schema failures in the streaming path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-fixed-schema-'));
    temporaryDirectories.push(directory);
    const schema = join(directory, 'bad-schema.csv');
    await writeFile(schema, 'column,start\nname,0\n');

    const result = in2csvStream(['--format', 'fixed', '--schema', schema], {
      cwd: directory,
      env: {},
      stdin: 'Alice\n',
    });

    await expect(collectCliStreamResult(result)).rejects.toThrow(
      'ValueError: A column named "length" must exist in the schema file.',
    );
  });

  it.each([
    ['ascii', Buffer.from([0x80, 0x0a])],
    ['ascii', Buffer.from([0x81, 0x0a])],
    ['ascii', Buffer.from([0xff, 0x0a])],
    ['windows-1252', Buffer.from([0x81, 0x0a])],
    ['gbk', Buffer.from([0x80, 0x0a])],
    ['utf-16', Buffer.from([0x41, 0x00, 0x0a, 0x00])],
  ])(
    'routes stream-unsafe %s decoding through strict buffered validation',
    async (encoding, input) => {
      const result = in2csvStream(
        ['--format', 'fixed', '--schema', fixturePath('fixed_schema.csv'), '--encoding', encoding],
        {
          cwd: process.cwd(),
          env: {},
          stdinBuffer: input,
        },
      );

      await expect(collectCliStreamResult(result)).rejects.toThrow(
        `Your file is not "${encoding}" encoded.`,
      );
    },
  );

  it.each(['plain', 'gzip'])(
    'streams UTF-16LE fixed-width %s files without stripping code-unit bytes',
    async (kind) => {
      const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-fixed-utf16-'));
      temporaryDirectories.push(directory);
      const path = join(directory, kind === 'gzip' ? 'input.fixed.gz' : 'input.fixed');
      const schemaPath = join(directory, 'schema.csv');
      const input = Buffer.from('Ali\0ce030\nBob  041\n', 'utf16le');
      await writeFile(path, kind === 'gzip' ? gzipSync(input) : input);
      await writeFile(
        schemaPath,
        Buffer.from('column,start,length\nname,0,5\nage,5,3\n', 'utf16le'),
      );

      const result = await collectCliStreamResult(
        in2csvStream(
          ['--format', 'fixed', '--schema', schemaPath, '--encoding', 'utf-16le', path],
          {
            cwd: directory,
            env: {},
          },
        ),
      );

      expect(result).toEqual({
        exitCode: 0,
        stdout: 'name,age\nAlice,030\nBob,041\n',
        stderr: '',
      });
    },
  );

  it('ends fixed-width stderr without requiring stdout consumption', async () => {
    const result = in2csvStream(
      ['--format', 'fixed', '--schema', fixturePath('fixed_schema.csv')],
      {
        cwd: process.cwd(),
        env: {},
        stdin: 'Alice030\n',
      },
    );

    await expect(
      Promise.race([
        result.stderr[Symbol.asyncIterator]().next(),
        new Promise<never>((_resolve, reject) => {
          setTimeout(() => {
            reject(new Error('fixed-width stderr did not end independently'));
          }, 500);
        }),
      ]),
    ).resolves.toEqual({ done: true, value: undefined });
  });

  it('ignores --linenumbers for GeoJSON conversion', async () => {
    const result = await collectCliStreamResult(
      in2csvStream(['--format', 'geojson', '--linenumbers'], {
        cwd: process.cwd(),
        env: {},
        stdin: '{"type":"FeatureCollection","features":[]}',
      }),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'id,geojson,type,longitude,latitude\n',
      stderr: '',
    });
  });
});
