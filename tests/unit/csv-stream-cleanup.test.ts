import { describe, expect, it } from 'vitest';

import { parseCsvRecordStream } from '@services/parsing/csv-stream';

describe('CSV stream cleanup', () => {
  it('preserves a sniffed-dialect error when iterator cleanup also fails', async () => {
    let nextCalls = 0;
    let returnCalls = 0;
    const input: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => {
        return {
          next: async (): Promise<IteratorResult<Uint8Array>> => {
            nextCalls += 1;
            return nextCalls === 1
              ? { done: false, value: Buffer.from('a;b\n1;2\n') }
              : { done: true, value: undefined };
          },
          return: async (): Promise<IteratorResult<Uint8Array>> => {
            returnCalls += 1;
            throw new Error('cleanup failed');
          },
        };
      },
    };

    await expect(
      collect(
        parseCsvRecordStream(input, {
          escapechar: ';',
          snifflimit: -1,
        }),
      ),
    ).rejects.toThrow('ValueError: bad delimiter or escapechar value');
    expect(returnCalls).toBe(1);
  });

  it('preserves a replayed source failure when iterator cleanup also fails', async () => {
    let returnCalls = 0;
    let nextCalls = 0;
    const input: AsyncIterable<Uint8Array> = {
      [Symbol.asyncIterator]: () => ({
        next: async (): Promise<IteratorResult<Uint8Array>> => {
          nextCalls += 1;
          if (nextCalls === 1) {
            return { done: false, value: Buffer.from('a,b\n1,2\n') };
          }
          throw new Error('source failed');
        },
        return: async (): Promise<IteratorResult<Uint8Array>> => {
          returnCalls += 1;
          throw new Error('cleanup failed');
        },
      }),
    };

    await expect(collect(parseCsvRecordStream(input, { snifflimit: 7 }))).rejects.toThrow(
      'source failed',
    );
    expect(returnCalls).toBe(1);
  });
});

const collect = async (records: AsyncIterable<string[]>): Promise<string[][]> => {
  const output: string[][] = [];
  for await (const record of records) output.push(record);
  return output;
};
