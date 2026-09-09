import { randomBytes } from 'node:crypto';
import fs, { type ReadStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { gzipSync } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import { csvcleanStream } from '@cli/commands/csvclean';
import type { CliChunk, CliStreamResult } from '@cli/run';

const within = async <T>(work: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error('cancellation did not settle'));
        }, 300);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const command = (input: AsyncIterable<Uint8Array>): CliStreamResult =>
  csvcleanStream(['-d', ',', '--length-mismatch'], {
    cwd: process.cwd(),
    env: {},
    readStdinStream: () => input,
  });

const deferredInput = (initial?: string) => {
  let release!: (value: IteratorResult<Uint8Array>) => void;
  const pending = new Promise<IteratorResult<Uint8Array>>((resolve) => {
    release = resolve;
  });
  let requested = 0;
  let returned = 0;
  let cleaned = false;
  const source: AsyncIterable<Uint8Array> = {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        requested += 1;
        return requested === 1 && initial !== undefined
          ? Promise.resolve({ done: false, value: Buffer.from(initial) })
          : pending;
      },
      return: async () => {
        returned += 1;
        release({ done: true, value: undefined });
        await new Promise((resolve) => {
          setImmediate(resolve);
        });
        cleaned = true;
        return { done: true, value: undefined };
      },
    }),
  };
  return {
    source,
    release: () => {
      release({ done: true, value: undefined });
    },
    state: () => ({ requested, returned, cleaned }),
  };
};

const stop = (iterator: AsyncIterator<CliChunk>, failure?: Error) =>
  failure ? iterator.throw?.(failure) : iterator.return?.();

const tick = async (): Promise<void> => {
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
};

describe('csvclean idle input cancellation', () => {
  it('keeps completed buffered conversion status when consumers stop', async () => {
    const result = csvcleanStream(['--length-mismatch', '--encoding', 'latin1'], {
      cwd: process.cwd(),
      env: {},
      stdinBuffer: Buffer.from('name\nAndré\n', 'latin1'),
    });
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    await within(Promise.all([stdout.return?.(), stderr.return?.()]));
    await expect(within(Promise.resolve(result.exitCode))).resolves.toBe(0);
  });

  it.each(['.csv', '.csv.gz'])(
    'closes the underlying %s file when both consumers cancel',
    async (suffix) => {
      const directory = await mkdtemp(join(tmpdir(), 'csvclean-file-cancel-'));
      const path = join(directory, `input${suffix}`);
      const csv = Buffer.from(
        `a,b\n${randomBytes(1024 * 1024)
          .toString('hex')
          .replace(/(.{80})/g, '$1,1\n')}`,
      );
      await writeFile(path, suffix.endsWith('.gz') ? gzipSync(csv) : csv);
      let source: ReadStream | undefined;
      const original = fs.createReadStream;
      const spy = vi.spyOn(fs, 'createReadStream').mockImplementation((filename, options) => {
        source = original(filename, options);
        return source;
      });
      syncBuiltinESMExports();
      const result = csvcleanStream(['-d', ',', '--length-mismatch', path], {
        cwd: directory,
        env: {},
      });
      const stdout = result.stdout[Symbol.asyncIterator]();
      const stderr = result.stderr[Symbol.asyncIterator]();
      try {
        await stdout.next();
        await within(Promise.all([stdout.return?.(), stderr.return?.()]));
        await expect(within(Promise.resolve(result.exitCode))).resolves.toBe(1);
        expect(source?.destroyed).toBe(true);
        expect(source?.closed).toBe(true);
      } finally {
        source?.destroy();
        await Promise.allSettled([stdout.return?.(), stderr.return?.(), result.exitCode]);
        spy.mockRestore();
        syncBuiltinESMExports();
        await rm(directory, { recursive: true });
      }
    },
  );

  it.each([
    new Error('input read failed'),
    Object.assign(new Error('disk read failed'), { code: 'EIO' }),
    Object.assign(new Error('upstream independently aborted'), {
      code: 'ABORT_ERR',
      cause: new Error('upstream cancelled'),
    }),
  ])('preserves a simultaneous input failure: %s', async (failure) => {
    let rejectRead!: (error: unknown) => void;
    const pending = new Promise<IteratorResult<Uint8Array>>((_resolve, reject) => {
      rejectRead = reject;
    });
    let read = false;
    let closed = false;
    const result = command({
      [Symbol.asyncIterator]: () => ({
        next: () => {
          if (read) return pending;
          read = true;
          return Promise.resolve({ done: false, value: Buffer.from('a,b\n1\n') });
        },
        return: async () => {
          rejectRead(failure);
          await tick();
          closed = true;
          return { done: true, value: undefined };
        },
      }),
    });
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    const completion = Promise.resolve(result.exitCode).catch((error: unknown) => error);
    await Promise.all([stdout.next(), stderr.next()]);
    await tick();
    await within(Promise.allSettled([stdout.return?.(), stderr.return?.()]));
    await expect(within(completion)).resolves.toBe(failure);
    expect(closed).toBe(true);
  });

  it('reports cancellation while clean rows are blocked by output backpressure', async () => {
    let readChunks = 0;
    let inputClosed = false;
    const input = (async function* () {
      try {
        yield Buffer.from('a\n');
        for (; readChunks < 1_000; readChunks += 1) {
          yield Buffer.from('1\n'.repeat(1_000));
        }
      } finally {
        inputClosed = true;
      }
    })();
    const result = command(input);
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    await stdout.next();
    await new Promise((resolve) => {
      setTimeout(resolve, 20);
    });
    await within(Promise.all([stdout.return?.(), stderr.return?.()]));
    expect(readChunks).toBeLessThan(1_000);
    expect(inputClosed).toBe(true);
    await expect(within(Promise.resolve(result.exitCode))).resolves.toBe(1);
  });

  it.each(['return', 'throw'] as const)(
    'closes both channels before first next with %s',
    async (action) => {
      const input = deferredInput();
      const result = command(input.source);
      const stdout = result.stdout[Symbol.asyncIterator]();
      const stderr = result.stderr[Symbol.asyncIterator]();
      const failure = action === 'throw' ? new Error('consumer stopped') : undefined;
      const closing = Promise.allSettled([stop(stdout, failure), stop(stderr, failure)]);
      try {
        const settled = await within(closing);
        await expect(within(Promise.resolve(result.exitCode))).resolves.toBe(1);
        if (failure) {
          expect(settled).toEqual([
            { status: 'rejected', reason: failure },
            { status: 'rejected', reason: failure },
          ]);
        }
        expect(input.state()).toMatchObject({ returned: 1, cleaned: true });
      } finally {
        input.release();
        await Promise.allSettled([closing, result.exitCode]);
      }
    },
  );

  it('closes a cooperative source while its next read is pending and awaits cleanup', async () => {
    const input = deferredInput('a,b\n1\n');
    const result = command(input.source);
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    try {
      await Promise.all([stdout.next(), stderr.next()]);
      await tick();
      expect(input.state().requested).toBe(2);
      await within(Promise.all([stdout.return?.(), stderr.return?.(), result.exitCode]));
      expect(input.state()).toMatchObject({ returned: 1, cleaned: true });
    } finally {
      input.release();
      await Promise.allSettled([stdout.return?.(), stderr.return?.(), result.exitCode]);
    }
  });

  it('destroys an idle Node input when both channels return', async () => {
    const input = new PassThrough();
    const result = command(input);
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    input.write('a,b\n1\n');
    try {
      await Promise.all([stdout.next(), stderr.next()]);
      await tick();
      await within(Promise.all([stdout.return?.(), stderr.return?.(), result.exitCode]));
      expect(input.destroyed).toBe(true);
      expect(input.closed).toBe(true);
    } finally {
      input.destroy();
      await Promise.allSettled([stdout.return?.(), stderr.return?.(), result.exitCode]);
    }
  });

  it('lets stderr continue after stdout returns while input is idle', async () => {
    const input = new PassThrough();
    const result = command(input);
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    input.write('a,b\n1\n');
    try {
      await Promise.all([stdout.next(), stderr.next()]);
      await tick();
      await within(Promise.resolve(stdout.return?.()));
      expect(input.destroyed).toBe(false);
      input.end('2\n');
      const chunks: string[] = [];
      for (;;) {
        const next = await within(stderr.next());
        if (next.done) break;
        chunks.push(Buffer.from(next.value).toString());
      }
      expect(chunks.join('')).toContain('Expected 2 columns, found 1 columns');
      await expect(within(Promise.resolve(result.exitCode))).resolves.toBe(1);
    } finally {
      input.destroy();
      await Promise.allSettled([stdout.return?.(), stderr.return?.(), result.exitCode]);
    }
  });

  it('preserves active consumer errors while awaiting input cleanup', async () => {
    const input = deferredInput('a,b\n1\n');
    const result = command(input.source);
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    const failure = new Error('consumer failed');
    try {
      await Promise.all([stdout.next(), stderr.next()]);
      await tick();
      const settled = await within(
        Promise.allSettled([stdout.throw?.(failure), stderr.throw?.(failure), result.exitCode]),
      );
      expect(settled).toEqual([
        { status: 'rejected', reason: failure },
        { status: 'rejected', reason: failure },
        { status: 'fulfilled', value: 1 },
      ]);
      expect(input.state()).toMatchObject({ returned: 1, cleaned: true });
    } finally {
      input.release();
      await Promise.allSettled([stdout.return?.(), stderr.return?.(), result.exitCode]);
    }
  });

  it('preserves a producer failure when channels are subsequently cancelled', async () => {
    const failure = new Error('input failed');
    const result = command({
      [Symbol.asyncIterator]: () => ({
        next: () => Promise.reject(failure),
        return: () => Promise.reject(new Error('cleanup failed')),
      }),
    });
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    const initial = await Promise.allSettled([stdout.next(), stderr.next(), result.exitCode]);
    expect(initial).toEqual(
      Array.from({ length: 3 }, () => ({ status: 'rejected', reason: failure })),
    );
    const cancelled = await within(Promise.allSettled([stdout.return?.(), stderr.return?.()]));
    expect(cancelled[1]).toEqual({ status: 'rejected', reason: failure });
  });
});
