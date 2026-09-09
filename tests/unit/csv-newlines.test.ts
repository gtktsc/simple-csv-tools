import { describe, expect, it } from 'vitest';

import { normalizeCsvInputStream, normalizeCsvInputText } from '@helpers/csv-newlines';

describe('CSV input newline modes', () => {
  it('applies universal newlines only to explicit file input', () => {
    const input = 'a\r\nb\rc\n';

    expect(normalizeCsvInputText(input, undefined)).toBe(input);
    expect(normalizeCsvInputText(input, true)).toBe(input);
    expect(normalizeCsvInputText(input, false)).toBe('a\nb\nc\n');
  });

  it('retains pending CR across empty stream chunks', async () => {
    async function* chunks(): AsyncIterable<Uint8Array> {
      for (const value of ['a\r', '', '\nb\r', '', 'c\r', '']) {
        yield Buffer.from(value);
      }
    }

    const output: Buffer[] = [];
    for await (const chunk of normalizeCsvInputStream(chunks(), false)) {
      output.push(Buffer.from(chunk));
    }

    expect(Buffer.concat(output).toString('utf8')).toBe('a\nb\nc\n');
  });

  it('normalizes in-chunk CRLF and bare CR while retaining a CR-only chunk', async () => {
    async function* chunks(): AsyncIterable<Uint8Array> {
      yield Buffer.from('\rA\r\n');
      yield Buffer.from('\r');
    }

    const output: Buffer[] = [];
    for await (const chunk of normalizeCsvInputStream(chunks(), false)) {
      output.push(Buffer.from(chunk));
    }

    expect(Buffer.concat(output).toString('utf8')).toBe('\nA\n\n');
  });

  it.each([undefined, true] as const)(
    'passes through stream chunks in raw mode %s',
    async (stdinTextMode) => {
      async function* chunks(): AsyncIterable<Uint8Array> {
        yield Buffer.from('a\r');
        yield Buffer.alloc(0);
        yield Buffer.from('\nb\r');
      }

      const output: Buffer[] = [];
      for await (const chunk of normalizeCsvInputStream(chunks(), stdinTextMode)) {
        output.push(Buffer.from(chunk));
      }

      expect(Buffer.concat(output).toString('utf8')).toBe('a\r\nb\r');
    },
  );
});
