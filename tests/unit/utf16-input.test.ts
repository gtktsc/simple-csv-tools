import iconv from 'iconv-lite';
import { describe, expect, it } from 'vitest';

import { detectUtf16Input } from '@adapters/io/encoding';

const TEXT = 'imię,emoji\nŻółć,🙂\n';

async function* chunksOf(bytes: Uint8Array, size: number): AsyncIterable<Uint8Array> {
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield await Promise.resolve(bytes.subarray(offset, offset + size));
  }
}

const read = async (bytes: Uint8Array, size: number, encoding = 'utf-8-sig'): Promise<Buffer> => {
  const output: Uint8Array[] = [];
  for await (const chunk of detectUtf16Input(chunksOf(bytes, size), encoding)) output.push(chunk);
  return Buffer.concat(output);
};

describe('detectUtf16Input', () => {
  it.each([1, 2, 3, 7, 1000])('converts UTF-16 that arrives in %i-byte chunks', async (size) => {
    for (const encoding of ['utf-16le', 'utf-16be']) {
      const bytes = iconv.encode(TEXT, encoding, { addBOM: true });
      expect((await read(bytes, size)).toString()).toBe(TEXT);
    }
  });

  it.each([
    ['plain text', Buffer.from(TEXT)],
    ['a UTF-8 byte order mark', Buffer.from(`\uFEFF${TEXT}`)],
    ['a UTF-32 byte order mark', Buffer.from([0xff, 0xfe, 0, 0, 0x61, 0, 0, 0])],
    ['one byte', Buffer.from('a')],
    ['no bytes', Buffer.alloc(0)],
  ])('passes %s through unchanged', async (_title, bytes) => {
    expect(await read(bytes, 3)).toEqual(bytes);
  });

  it('reads a file that has only a byte order mark', async () => {
    expect(await read(Buffer.from([0xff, 0xfe]), 1)).toEqual(Buffer.alloc(0));
  });

  it('leaves input alone when another encoding is set', async () => {
    const bytes = iconv.encode(TEXT, 'utf-16le', { addBOM: true });
    expect(await read(bytes, 5, 'latin-1')).toEqual(bytes);
  });

  it('rejects a truncated character', async () => {
    const bytes = iconv.encode(TEXT, 'utf-16le', { addBOM: true });
    await expect(read(bytes.subarray(0, -1), 5)).rejects.toThrow('is not "utf-16" encoded');
  });
});
