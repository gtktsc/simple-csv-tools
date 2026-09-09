import { randomBytes } from 'node:crypto';
import fs, { type ReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readRawInputStream } from '@adapters/io';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('owned input cancellation signal', () => {
  it('closes a Node input when the consumer returns without aborting it', async () => {
    const input = new PassThrough();
    input.write('a\n1\n');
    const iterator = readRawInputStream('-', {
      cwd: process.cwd(),
      readStdinStream: () => input,
    })[Symbol.asyncIterator]();
    await iterator.next();
    await iterator.return?.();
    expect(input.destroyed).toBe(true);
    expect(input.closed).toBe(true);
  });

  it('does not open stdin after prior cancellation', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    controller.abort(reason);
    const readStdinStream = vi.fn();
    const input = readRawInputStream('-', {
      cwd: process.cwd(),
      signal: controller.signal,
      readStdinStream,
    });
    await expect(input[Symbol.asyncIterator]().next()).rejects.toBe(reason);
    expect(readStdinStream).not.toHaveBeenCalled();
  });

  it('closes a source cancelled during provider initialization before reading it', async () => {
    const controller = new AbortController();
    const reason = new Error('cancelled');
    let closed = false;
    const next = vi.fn();
    const input = readRawInputStream('-', {
      cwd: process.cwd(),
      signal: controller.signal,
      readStdinStream: () => {
        controller.abort(reason);
        return {
          [Symbol.asyncIterator]: () => ({
            next,
            return: async () => {
              await Promise.resolve();
              closed = true;
              return { done: true, value: undefined };
            },
          }),
        };
      },
    });
    await expect(input[Symbol.asyncIterator]().next()).rejects.toBe(reason);
    expect(next).not.toHaveBeenCalled();
    expect(closed).toBe(true);
  });

  it.each(['.csv', '.csv.gz'])(
    'closes the owned %s file before cancellation settles',
    async (suffix) => {
      const directory = await mkdtemp(join(tmpdir(), 'csv-input-abort-'));
      directories.push(directory);
      const path = join(directory, `input${suffix}`);
      const bytes = randomBytes(512 * 1024);
      await writeFile(path, suffix.endsWith('.gz') ? gzipSync(bytes) : bytes);
      let source: ReadStream | undefined;
      const createReadStream = fs.createReadStream;
      vi.spyOn(fs, 'createReadStream').mockImplementation((filename, options) => {
        source = createReadStream(filename, options);
        return source;
      });
      syncBuiltinESMExports();
      const controller = new AbortController();
      const iterator = readRawInputStream(path, {
        cwd: directory,
        signal: controller.signal,
      })[Symbol.asyncIterator]();
      await iterator.next();
      controller.abort();
      const drain = async (): Promise<void> => {
        while (!(await iterator.next()).done) {
          // Already decoded chunks may precede the source abort.
        }
      };
      await expect(drain()).rejects.toMatchObject({ code: 'ABORT_ERR' });
      expect(source?.destroyed).toBe(true);
      expect(source?.closed).toBe(true);
    },
  );
});
