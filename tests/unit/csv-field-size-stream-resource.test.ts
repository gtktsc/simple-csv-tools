import { describe, expect, it } from 'vitest';

import { CsvFieldSizeScanner } from '@services/parsing/csv-field-size';
import { parseCsvRecordStream } from '@services/parsing/csv-stream';

const fieldLimitMessage = (limit: number, line: number): string =>
  `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${limit} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.`;

describe('CSV streaming field-size resource bounds', () => {
  it('returns the original scanner error after failure', () => {
    const scanner = new CsvFieldSizeScanner({ delimiter: ',', maxfieldsize: 1 });
    const failed = scanner.write('ab');
    expect(failed.error).toBeInstanceOf(Error);
    expect(scanner.write('ignored')).toEqual({ output: '', error: failed.error });
  });

  it.each([undefined, '\\'] as const)(
    'rejects an unterminated oversized field before pulling later chunks with escapechar %s',
    async (escapechar) => {
      let pulls = 0;
      let closed = false;
      async function* input(): AsyncIterable<Uint8Array> {
        try {
          pulls += 1;
          yield Buffer.from('h\nok\n"abcd');
          pulls += 1;
          throw new Error('source consumed beyond field limit');
        } finally {
          closed = true;
        }
      }

      const iterator = parseCsvRecordStream(input(), {
        delimiter: ',',
        escapechar,
        maxfieldsize: 3,
      })[Symbol.asyncIterator]();

      await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
      await expect(iterator.next()).resolves.toEqual({ value: ['ok'], done: false });
      await expect(iterator.next()).rejects.toThrow(fieldLimitMessage(3, 3));
      expect(pulls).toBe(1);
      expect(closed).toBe(true);
    },
  );

  it('counts byte-split Unicode code points after skipped spaces and normalized CRLF', async () => {
    const encoded = Buffer.from('h\r\n  "😀😀');
    let pulledSentinel = false;
    let closed = false;
    async function* input(): AsyncIterable<Uint8Array> {
      try {
        for (let index = 0; index < encoded.length; index += 1) {
          yield encoded.subarray(index, index + 1);
        }
        pulledSentinel = true;
        throw new Error('source consumed beyond Unicode field limit');
      } finally {
        closed = true;
      }
    }

    const iterator = parseCsvRecordStream(input(), {
      delimiter: ',',
      maxfieldsize: 1,
      skipInitialSpace: true,
      stdinTextMode: false,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
    await expect(iterator.next()).rejects.toThrow(fieldLimitMessage(1, 2));
    expect(pulledSentinel).toBe(false);
    expect(closed).toBe(true);
  });

  it('counts an escaped code point split from its escape token before pulling later chunks', async () => {
    let pulls = 0;
    let closed = false;
    async function* input(): AsyncIterable<Uint8Array> {
      try {
        for (const value of ['h\n', 'ab\\', 'c']) {
          pulls += 1;
          yield Buffer.from(value);
        }
        pulls += 1;
        throw new Error('source consumed beyond escaped field limit');
      } finally {
        closed = true;
      }
    }

    const iterator = parseCsvRecordStream(input(), {
      delimiter: ',',
      escapechar: '\\',
      maxfieldsize: 2,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
    await expect(iterator.next()).rejects.toThrow(fieldLimitMessage(2, 2));
    expect(pulls).toBe(3);
    expect(closed).toBe(true);
  });

  it('accepts a non-strict unterminated quoted field exactly at the limit', async () => {
    await expect(
      collect(
        parseCsvRecordStream(bytes('h\n"abc'), {
          delimiter: ',',
          maxfieldsize: 3,
        }),
      ),
    ).resolves.toEqual([['h'], ['abc']]);
  });

  it('counts the newline synthesized for a dangling escape at clean EOF', async () => {
    const input = 'h\nv\\';

    await expect(
      collect(
        parseCsvRecordStream(bytes(input), {
          escapechar: '\\',
          maxfieldsize: 2,
        }),
      ),
    ).resolves.toEqual([['h'], ['v\n']]);
    await expect(
      collect(
        parseCsvRecordStream(bytes(input), {
          escapechar: '\\',
          maxfieldsize: 1,
        }),
      ),
    ).rejects.toThrow(fieldLimitMessage(1, 2));
  });

  it('counts a doubled quote before reading the rest of its quoted field', async () => {
    await expect(
      collect(
        parseCsvRecordStream(bytes('h\n"a""b"\n'), {
          maxfieldsize: 1,
        }),
      ),
    ).rejects.toThrow(fieldLimitMessage(1, 2));
  });

  it('rejects a bare stdin carriage return while enforcing a field limit', async () => {
    await expect(
      collect(
        parseCsvRecordStream(bytes('h\n1\r2\n'), {
          maxfieldsize: 9,
          stdinTextMode: true,
        }),
      ),
    ).rejects.toThrow(
      "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
    );
  });

  it.each([
    { name: 'CRLF', input: '"h"\r\nx\r\n' },
    { name: 'LF', input: '"h"\nx\n' },
    { name: 'EOF', input: '"h"\nx' },
  ])(
    'validates an unquoted numeric field at $name while enforcing a field limit',
    async ({ input }) => {
      await expect(
        collect(
          parseCsvRecordStream(bytes(input), {
            quoting: 2,
            maxfieldsize: 9,
          }),
        ),
      ).rejects.toThrow("ValueError: could not convert string to float: 'x'");
    },
  );

  it.each([
    {
      input: 'aéb\nxéy\n',
      options: { delimiter: 'é' },
      expected: [
        ['a', 'b'],
        ['x', 'y'],
      ],
    },
    { input: 'h\n😀x😀\n', options: { delimiter: ',', quotechar: '😀' }, expected: [['h'], ['x']] },
  ] as const)(
    'does not count multibyte syntax tokens as field data %#',
    async ({ input, options, expected }) => {
      await expect(
        collect(
          parseCsvRecordStream(bytes(input), {
            ...options,
            maxfieldsize: 1,
          }),
        ),
      ).resolves.toEqual(expected);
    },
  );

  it('closes the source when a consumer cancels after a completed record', async () => {
    let closed = false;
    async function* input(): AsyncIterable<Uint8Array> {
      try {
        yield Buffer.from('h\n');
        yield Buffer.from('pending');
      } finally {
        closed = true;
      }
    }

    const iterator = parseCsvRecordStream(input(), {
      delimiter: ',',
      maxfieldsize: 10,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
    await iterator.return?.();
    expect(closed).toBe(true);
  });
});

async function* bytes(value: string): AsyncIterable<Uint8Array> {
  const encoded = Buffer.from(value);
  for (let index = 0; index < encoded.length; index += 1) {
    yield encoded.subarray(index, index + 1);
  }
}

const collect = async (records: AsyncIterable<string[]>): Promise<string[][]> => {
  const output: string[][] = [];
  for await (const record of records) output.push(record);
  return output;
};
