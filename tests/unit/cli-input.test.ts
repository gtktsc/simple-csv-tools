import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const collect = async (input: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of input) chunks.push(chunk);
  return Buffer.concat(chunks);
};

describe('command text input policy', () => {
  it('uses only explicit context encoding, independent of host environment', async () => {
    vi.stubEnv('SIMPLE_CSV_TOOLS_ENCODING', 'latin1');
    const context = { cwd: process.cwd(), env: {}, stdinBuffer: Buffer.from('a\né\n') };
    expect(resolveInputEncoding(undefined, context)).toBe('utf-8-sig');
    expect(await readCommandInput(undefined, context)).toBe('a\né\n');
  });

  it('buffers legacy encoding from a stream-only stdin provider', async () => {
    let closed = false;
    const context = {
      cwd: process.cwd(),
      env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
      readStdinStream: async function* () {
        try {
          yield Buffer.from('a\n');
          yield Buffer.from([0xe9, 0x0a]);
        } finally {
          closed = true;
        }
      },
    };
    expect((await collect(readCsvInputStream('-', context))).toString()).toBe('a\né\n');
    expect(closed).toBe(true);
  });

  it('preserves UTF-8 bytes, BOM, and literal replacement characters', async () => {
    const bytes = Buffer.from('\uFEFFa\n�🙂\n');
    const context = { cwd: process.cwd(), env: {}, stdinBuffer: bytes };
    expect(await collect(readCsvInputStream('-', context, 'utf-8'))).toEqual(bytes);
  });

  it('keeps buffered signature-aware BOM semantics', async () => {
    const context = { cwd: process.cwd(), env: {}, stdinBuffer: Buffer.from('\uFEFFa\n') };
    expect(await readCommandInput('-', context)).toBe('a\n');
    expect(await readCommandInput('-', context, 'utf-8')).toBe('\uFEFFa\n');
  });

  it('preserves original source errors instead of labeling them encoding errors', async () => {
    const failure = new Error('source unavailable');
    const context = {
      cwd: process.cwd(),
      env: {},
      readStdinStream: async function* () {
        yield Buffer.from('a\n');
        throw failure;
      },
    };
    await expect(collect(readCsvInputStream('-', context))).rejects.toBe(failure);
  });

  it('closes the source when byte validation fails', async () => {
    let closed = false;
    const context = {
      cwd: process.cwd(),
      env: {},
      readStdinStream: async function* () {
        try {
          yield Buffer.from([0xff]);
        } finally {
          closed = true;
        }
      },
    };
    await expect(collect(readCsvInputStream('-', context))).rejects.toThrow(
      'not "utf-8-sig" encoded',
    );
    expect(closed).toBe(true);
  });

  it('validates file bytes and decodes explicit legacy input', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-input-encoding-'));
    directories.push(directory);
    const path = join(directory, 'latin1.csv');
    await writeFile(path, Buffer.from('a\né\n', 'latin1'));
    const context = { cwd: directory, env: {} };
    await expect(collect(readCsvInputStream(path, context))).rejects.toThrow(
      'not "utf-8-sig" encoded',
    );
    expect((await collect(readCsvInputStream(path, context, 'latin1'))).toString()).toBe('a\né\n');
  });

  it('validates original file bytes before removing NULs', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-input-nuls-'));
    directories.push(directory);
    const path = join(directory, 'input.csv');
    const context = { cwd: directory, env: {} };
    await writeFile(path, Buffer.from([0x61, 0x0a, 0xc2, 0x00, 0xa2, 0x0a]));
    await expect(collect(readCsvInputStream(path, context))).rejects.toThrow(
      'not "utf-8-sig" encoded',
    );
    await writeFile(path, 'a\0\n¢\0\n');
    expect((await collect(readCsvInputStream(path, context))).toString()).toBe('a\n¢\n');
  });
});
