import { randomBytes } from 'node:crypto';
import fs, { type ReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readRawInputStream } from '@adapters/io';

const directories: string[] = [];
const sources: ReadStream[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await Promise.all(
    sources.splice(0).map(async (source) => {
      source.destroy();
      await finished(source, { cleanup: true }).catch(() => undefined);
    }),
  );
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

const trackedInput = async (): Promise<string> => {
  const cwd = await mkdtemp(join(tmpdir(), 'csv-gzip-cleanup-'));
  directories.push(cwd);
  const input = join(cwd, 'input.csv.gz');
  await writeFile(input, gzipSync(randomBytes(512 * 1024)));
  const createReadStream = fs.createReadStream;
  vi.spyOn(fs, 'createReadStream').mockImplementation((path, options) => {
    const source = createReadStream(path, options);
    sources.push(source);
    return source;
  });
  syncBuiltinESMExports();
  return input;
};

describe('gzip input stream ownership', () => {
  it('closes the underlying file descriptor when decompressed output stops early', async () => {
    const input = await trackedInput();
    const iterator = readRawInputStream(input, { cwd: process.cwd() })[Symbol.asyncIterator]();
    expect((await iterator.next()).done).toBe(false);
    expect(sources).toHaveLength(1);
    await iterator.return?.();

    expect(sources[0].destroyed).toBe(true);
    expect(sources[0].closed).toBe(true);
  });

  it('closes the source after consuming decompressed output', async () => {
    const input = await trackedInput();
    for await (const chunk of readRawInputStream(input, { cwd: process.cwd() })) {
      expect(chunk.byteLength).toBeGreaterThan(0);
    }
    expect(sources[0].closed).toBe(true);
  });

  it('forwards the original source failure and closes its file descriptor', async () => {
    const input = await trackedInput();
    const iterator = readRawInputStream(input, { cwd: process.cwd() })[Symbol.asyncIterator]();
    await iterator.next();
    const failure = new Error('source read failed');
    sources[0].destroy(failure);
    const consume = async (): Promise<void> => {
      while (!(await iterator.next()).done) {
        /* Drain already decompressed output. */
      }
    };

    await expect(consume()).rejects.toBe(failure);
    expect(sources[0].closed).toBe(true);
  });

  it('preserves decompression failures while closing the source', async () => {
    const input = await trackedInput();
    await writeFile(input, gzipSync(randomBytes(1024)).subarray(0, 100));
    const consume = async (): Promise<void> => {
      for await (const chunk of readRawInputStream(input, { cwd: process.cwd() })) {
        expect(chunk.byteLength).toBeGreaterThan(0);
      }
    };

    await expect(consume()).rejects.toThrow('unexpected end of file');
    expect(sources[0].closed).toBe(true);
  });
});
