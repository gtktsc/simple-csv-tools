import { describe, expect, it } from 'vitest';

import { parseCsvRecordInfoStream, parseCsvRecordStream } from '@services/parsing/csv-stream';

import { readCsv } from '../../src/api/csv.js';

describe('CSV stream unterminated quoted EOF', () => {
  const input = 'h,k\n1,2\n"abc,\ndef';

  it.each([1, 2, 3, 64])(
    'matches buffered non-strict parsing across chunk size %s',
    async (chunkSize) => {
      await expect(collect(parseCsvRecordStream(bytes(input, chunkSize)))).resolves.toEqual(
        readCsv(input),
      );
    },
  );

  it('keeps physical line information for the accepted final record', async () => {
    await expect(collectInfo(parseCsvRecordInfoStream(bytes(input, 1)))).resolves.toEqual([
      { record: ['h', 'k'], line: 1 },
      { record: ['1', '2'], line: 2 },
      { record: ['abc,\ndef'], line: 4 },
    ]);
  });

  it('closes an astral quote character split across byte chunks', async () => {
    const astralInput = 'h\n😀abc,def';
    const options = { quotechar: '😀' } as const;

    await expect(collect(parseCsvRecordStream(bytes(astralInput, 1), options))).resolves.toEqual(
      readCsv(astralInput, options),
    );
  });

  it('preserves a source failure instead of treating it as clean EOF', async () => {
    async function* failingInput(): AsyncIterable<Uint8Array> {
      yield Buffer.from('h\n"abc');
      throw new Error('source failed before EOF');
    }

    await expect(collect(parseCsvRecordStream(failingInput()))).rejects.toThrow(
      'source failed before EOF',
    );
  });
});

async function* bytes(value: string, chunkSize: number): AsyncIterable<Uint8Array> {
  const encoded = Buffer.from(value);
  for (let index = 0; index < encoded.length; index += chunkSize) {
    yield encoded.subarray(index, index + chunkSize);
  }
}

const collect = async (records: AsyncIterable<string[]>): Promise<string[][]> => {
  const output: string[][] = [];
  for await (const record of records) output.push(record);
  return output;
};

const collectInfo = async (
  records: AsyncIterable<{ record: string[]; line: number }>,
): Promise<Array<{ record: string[]; line: number }>> => {
  const output: Array<{ record: string[]; line: number }> = [];
  for await (const record of records) output.push(record);
  return output;
};
