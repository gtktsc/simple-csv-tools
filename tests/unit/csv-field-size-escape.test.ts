import { describe, expect, it } from 'vitest';

import { parseCsv } from '@services/parsing/csv';
import { CsvFieldSizeScanner, enforceCsvFieldSizeLimit } from '@services/parsing/csv-field-size';
import { parseCsvRecordStream } from '@services/parsing/csv-stream';

describe('CSV escaped-newline field limits', () => {
  it('distinguishes raw, file, and stdin escaped CRLF inside quotes', async () => {
    const input = '"a\\\r\nb",c\r\n';
    const message =
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 2.';

    for (const { options, expected } of [
      { options: {}, expected: [['a\r\nb', 'c']] },
      { options: { stdinTextMode: false }, expected: [['a\nb', 'c']] },
      { options: { stdinTextMode: true }, expected: [['a\n\nb', 'c']] },
    ] as const) {
      const dialect = { ...options, escapechar: '\\', noHeaderRow: true } as const;
      expect(parseCsv(input, dialect).rows).toEqual(expected);
      await expect(collect(parseCsvRecordStream(bytes(input), dialect))).resolves.toEqual(expected);
    }

    const fileOptions = { escapechar: '\\', maxfieldsize: 3, stdinTextMode: false } as const;
    expect(parseCsv(input, { ...fileOptions, noHeaderRow: true }).rows).toEqual([['a\nb', 'c']]);
    await expect(collect(parseCsvRecordStream(bytes(input), fileOptions))).resolves.toEqual([
      ['a\nb', 'c'],
    ]);

    for (const options of [{}, { stdinTextMode: true }] as const) {
      expect(() => parseCsv(input, { ...options, escapechar: '\\', maxfieldsize: 3 })).toThrow(
        message,
      );
      await expect(
        collect(
          parseCsvRecordStream(bytes(input), {
            ...options,
            escapechar: '\\',
            maxfieldsize: 3,
          }),
        ),
      ).rejects.toThrow(message);
    }
  });

  it('normalizes file CRLF before escaped record-boundary scanning', async () => {
    const input = 'a\\\r\nb,c\r\n';

    for (const { options, expected } of [
      { options: {}, expected: [['a\r'], ['b', 'c']] },
      { options: { stdinTextMode: false }, expected: [['a\nb', 'c']] },
      { options: { stdinTextMode: true }, expected: [['a\n'], ['b', 'c']] },
    ] as const) {
      const dialect = { ...options, escapechar: '\\', maxfieldsize: 3 } as const;
      expect(parseCsv(input, { ...dialect, noHeaderRow: true }).rows).toEqual(expected);
      await expect(collect(parseCsvRecordStream(bytes(input), dialect))).resolves.toEqual(expected);
    }
  });

  it('counts a literal escape immediately after a closing doubled-quote field', async () => {
    const input = '"a"\\x\n';
    const options = { escapechar: '\\', maxfieldsize: 2 } as const;
    const message =
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 1.';

    expect(() => parseCsv(input, options)).toThrow(message);
    await expect(collect(parseCsvRecordStream(bytes(input), options))).rejects.toThrow(message);
  });

  it('normalizes non-Error validator failures', () => {
    const failure = 'invalid field' as unknown as Error;
    const scanner = new CsvFieldSizeScanner({ delimiter: ',', maxfieldsize: 10 }, 1, {
      validateField: () => {
        throw failure;
      },
    });
    expect(scanner.end('value').error).toEqual(new Error('invalid field'));
  });

  it('supports field-limit errors when Error stacks are disabled', () => {
    const original = Error.stackTraceLimit;
    Error.stackTraceLimit = 0;
    try {
      expect(() => enforceCsvFieldSizeLimit('ab', { delimiter: ',', maxfieldsize: 1 })).toThrow(
        'FieldSizeLimitError',
      );
    } finally {
      Error.stackTraceLimit = original;
    }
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
