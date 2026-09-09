import { describe, expect, it } from 'vitest';

import { stringifyCsvRecordStream } from '@services/parsing/csv-stream';

import { readCsv, readCsvStream } from '../../src/api/csv.js';

describe('CSV stream newline and writer lifecycle', () => {
  it('keeps file-normalized escaped line numbers aligned with buffered reads', async () => {
    const input = 'h,k\r\na\\\r\nb,c\r\n';
    const options = {
      escapechar: '\\',
      lineNumbers: true,
      stdinTextMode: false,
    } as const;
    const streamed = await collectRows(readCsvStream(chunkedBytes(input), options));
    const expected = [
      ['line_numbers', 'h', 'k'],
      ['2', 'a\nb', 'c'],
    ];

    expect(readCsv(input, options)).toEqual(expected);
    expect(streamed).toEqual(expected);
  });

  it.each(['\r', '\r\n'])('preserves a blank %j physical record', async (input) => {
    expect(await collectRows(readCsvStream(singleChunk(input)))).toEqual([[]]);
  });

  it('accepts a CRLF record after an LF delimiter in stdin text mode', async () => {
    const input = 'a\nb\r\n';
    const options = { stdinTextMode: true };
    const expected = [['a'], ['b']];

    expect(readCsv(input, options)).toEqual(expected);
    expect(await collectRows(readCsvStream(singleChunk(input), options))).toEqual(expected);
  });

  it.each([
    {
      input: 'a,b\n1,2\r',
      expected: [
        ['a', 'b'],
        ['1', '2'],
      ],
    },
    { input: 'a,b\r', expected: [['a', 'b']] },
    { input: '\uFEFFa,b\r', expected: [['a', 'b']] },
    { input: 'a,b\n\r', expected: [['a', 'b'], []] },
    {
      input: 'a,b\n1,"two"\r',
      expected: [
        ['a', 'b'],
        ['1', 'two'],
      ],
    },
  ])('accepts terminal CR on stdin: $input', async ({ input, expected }) => {
    for (const options of [{ stdinTextMode: true }, { stdinTextMode: true, maxfieldsize: 3 }]) {
      expect(readCsv(input, options)).toEqual(expected);
      expect(await collectRows(readCsvStream(singleChunk(input), options))).toEqual(expected);
      expect(await collectRows(readCsvStream(chunkedBytes(input), options))).toEqual(expected);
    }
  });

  it.each(['a,b\n1,2\r3,4\n', 'a,b\n1,2\r3,4', 'a,b\n1,2\r\r'])(
    'rejects interior bare CR in stdin text mode: %j',
    async (input) => {
      const message = 'new-line character seen in unquoted field';
      for (const options of [{ stdinTextMode: true }, { stdinTextMode: true, maxfieldsize: 3 }]) {
        expect(() => readCsv(input, options)).toThrow(message);
        await expect(collectRows(readCsvStream(singleChunk(input), options))).rejects.toThrow(
          message,
        );
        await expect(collectRows(readCsvStream(chunkedBytes(input), options))).rejects.toThrow(
          message,
        );
      }
    },
  );

  it('retains a skipped CR across an empty input chunk', async () => {
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('skip\r');
      yield Buffer.alloc(0);
      yield Buffer.from('\nnext\n');
    }

    expect(await collectRows(readCsvStream(input(), { skipLines: 1 }))).toEqual([['next']]);
  });

  it('closes low-level writer input when its consumer stops early', async () => {
    let closed = false;
    let releaseInput!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* rows(): AsyncIterable<readonly unknown[]> {
      try {
        yield ['a'];
        await blocked;
        yield ['b'];
      } finally {
        closed = true;
      }
    }

    const iterator = stringifyCsvRecordStream(rows())[Symbol.asyncIterator]();
    const first = await iterator.next();
    expect(first.done).toBe(false);
    if (first.done) throw new Error('Expected first CSV writer chunk');
    expect(Buffer.from(first.value).toString('utf8')).toBe('a\n');

    const returned = iterator.return?.();
    releaseInput();
    await returned;

    expect(closed).toBe(true);
  });
});

async function* chunkedBytes(value: string): AsyncIterable<Uint8Array> {
  const bytes = Buffer.from(value);
  for (let index = 0; index < bytes.length; index += 1) {
    yield bytes.subarray(index, index + 1);
  }
}

async function* singleChunk(value: string): AsyncIterable<Uint8Array> {
  yield Buffer.from(value);
}

const collectRows = async (rows: AsyncIterable<string[]>): Promise<string[][]> => {
  const output: string[][] = [];
  for await (const row of rows) output.push(row);
  return output;
};
