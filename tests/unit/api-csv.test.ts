import { describe, expect, expectTypeOf, it } from 'vitest';

import * as csvApi from '../../src/api/csv.js';
import {
  CSV_EXTRA_FIELDS,
  CsvDictReader,
  CsvDictWriter,
  readCsv,
  readCsvStream,
  writeCsv,
  writeCsvStream,
} from '../../src/api/csv.js';

describe('CSV public API', () => {
  it('does not expose removed pre-release aliases', () => {
    expect(csvApi).not.toHaveProperty('reader');
    expect(csvApi).not.toHaveProperty('writer');
    expect(csvApi).not.toHaveProperty('DictReader');
    expect(csvApi).not.toHaveProperty('DictWriter');
  });

  it('round-trips array rows with dialect options', () => {
    const rows = [
      ['name', 'note'],
      ['Ada', 'x|y'],
      ['Grace', 'quoted'],
    ];
    const output = writeCsv(rows, { delimiter: '|' });

    expect(output).toBe('name|note\nAda|"x|y"\nGrace|quoted\n');
    expect(readCsv(output, { delimiter: '|' })).toEqual(rows);
  });

  it('normalizes embedded Mac line endings like this package writers', () => {
    expect(writeCsv([['a\rb']])).toBe('"a\nb"\n');
    expect(new CsvDictWriter(['value']).writeRow({ value: 'a\rb' })).toBe('"a\nb"\n');
  });

  it('adds this package line numbers using physical multiline record endings', () => {
    const input = '"h\n1",b\n"x\ny",2\nz\n\n';

    expect(readCsv(input, { lineNumbers: true })).toEqual([
      ['1', 'h\n1', 'b'],
      ['3', 'x\ny', '2'],
      ['4', 'z'],
      ['5'],
    ]);
    expect(readCsv(input, { lineNumbers: true, header: false })).toEqual([
      ['2', 'h\n1', 'b'],
      ['4', 'x\ny', '2'],
      ['5', 'z'],
      ['6'],
    ]);
    expect(readCsv('', { lineNumbers: true })).toEqual([]);
  });

  it('adds this package line numbers to array output without mutating input', () => {
    const rows = [
      ['name', 'score'],
      ['Ada\rLovelace', 10],
      ['Grace', 20],
    ] as const;

    expect(writeCsv(rows, { lineNumbers: true })).toBe(
      'line_number,name,score\n1,"Ada\nLovelace",10\n2,Grace,20\n',
    );
    expect(rows[0]).toEqual(['name', 'score']);
  });

  it('reads dictionaries using the first record as field names', () => {
    const records = [...new CsvDictReader('name,score\nAda,10\nGrace,20\n')];

    expect(records).toEqual([
      { name: 'Ada', score: '10' },
      { name: 'Grace', score: '20' },
    ]);
  });

  it('distinguishes missing dictionary fields from explicit blank fields by default', () => {
    const records = [...new CsvDictReader('name,score\nAda\nGrace,\n')];

    expect(records).toEqual([
      { name: 'Ada', score: null },
      { name: 'Grace', score: '' },
    ]);
  });

  it('preserves surplus dictionary columns in a collision-free symbol bucket by default', () => {
    const [record] = [...new CsvDictReader('remaining\nAda,extra,tail\n')];

    if (!record) throw new Error('Expected one dictionary row');
    expect(Object.keys(record)).toEqual(['remaining']);
    expect(record.remaining).toBe('Ada');
    expect(Object.getOwnPropertySymbols(record)).toEqual([CSV_EXTRA_FIELDS]);
    expect(record[CSV_EXTRA_FIELDS]).toEqual(['extra', 'tail']);
  });

  it('preserves surplus dictionary columns under an explicit rest key', () => {
    const records = [
      ...new CsvDictReader('name,score\nAda,10,extra,tail\n', {
        restKey: 'remaining',
      }),
    ];

    expect(records).toEqual([{ name: 'Ada', score: '10', remaining: ['extra', 'tail'] }]);
    const [record] = records;
    if (!record) throw new Error('Expected one dictionary row');
    expect(Object.getOwnPropertySymbols(record)).toEqual([]);
  });

  it('types surplus dictionary columns under a custom symbol rest key', () => {
    const restKey = Symbol('remaining');
    const [record] = [...new CsvDictReader('name\nAda,extra,tail\n', { restKey })];

    if (!record) throw new Error('Expected one dictionary row');
    expectTypeOf(record[restKey]).toEqualTypeOf<string[] | undefined>();
    expect(record[restKey]).toEqual(['extra', 'tail']);
  });

  it('allows callers to discard surplus dictionary columns explicitly', () => {
    const records = [...new CsvDictReader('name\nAda,extra\n', { restKey: null })];

    expect(records).toEqual([{ name: 'Ada' }]);
    const [record] = records;
    if (!record) throw new Error('Expected one dictionary row');
    expect(Object.getOwnPropertySymbols(record)).toEqual([]);
  });

  it('uses an explicit rest value for short dictionary rows and skips only blank physical records', () => {
    const records = [
      ...new CsvDictReader('name,score\nAda\n\n"",20\n', {
        restValue: 'MISSING',
      }),
    ];

    expect(records).toEqual([
      { name: 'Ada', score: 'MISSING' },
      { name: '', score: '20' },
    ]);
  });

  it('stores an explicit __proto__ rest key as inert own data', () => {
    const [record] = [
      ...new CsvDictReader('name\nAda,extra,tail\n', {
        restKey: '__proto__',
      }),
    ];

    if (!record) throw new Error('Expected one dictionary row');
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype);
    expect(Object.hasOwn(record, '__proto__')).toBe(true);
    expect(Object.getOwnPropertyDescriptor(record, '__proto__')).toMatchObject({
      configurable: true,
      enumerable: true,
      value: ['extra', 'tail'],
      writable: true,
    });
  });

  it('uses explicit dictionary field names and accepts empty input', () => {
    expect([...new CsvDictReader('Ada,10\n', { fieldNames: ['name', 'score'] })]).toEqual([
      { name: 'Ada', score: '10' },
    ]);
    expect(new CsvDictReader('').fieldNames).toEqual([]);
  });

  it('writes dictionaries in declared field order', () => {
    const dictWriter = new CsvDictWriter(['name', 'score']);

    expect(dictWriter.writeHeader()).toBe('name,score\n');
    expect(dictWriter.writeRows([{ score: 10, name: 'Ada' }, { name: 'Grace' }])).toBe(
      'Ada,10\nGrace,\n',
    );
  });

  it('rejects unexpected dictionary fields unless configured to ignore', () => {
    const strict = new CsvDictWriter(['name']);
    const lenient = new CsvDictWriter(['name'], { extrasAction: 'ignore' });

    expect(() => strict.writeRow({ name: 'Ada', extra: true })).toThrow(
      "dict contains fields not in fieldnames: 'extra'",
    );
    expect(lenient.writeRow({ name: 'Ada', extra: true })).toBe('Ada\n');
    expect(() => strict.writeRow({ name: 'Ada', "can't": true })).toThrow(
      'dict contains fields not in fieldnames: "can\'t"',
    );
    expect(() => strict.writeRow({ name: 'Ada', '\uFEFF': true })).toThrow(
      "dict contains fields not in fieldnames: '\\ufeff'",
    );
  });

  it('treats dictionary-reader surplus fields as unexpected dictionary-writer fields', () => {
    const [row] = [...new CsvDictReader('name\nAda,extra\n')];
    if (!row) throw new Error('Expected one dictionary row');

    expect(() => new CsvDictWriter(['name']).writeRow(row)).toThrow(
      'dict contains fields not in fieldnames: None',
    );
    expect(new CsvDictWriter(['name'], { extrasAction: 'ignore' }).writeRow(row)).toBe('Ada\n');
  });

  it('uses rest values only for missing dictionary keys', () => {
    const dictWriter = new CsvDictWriter(['present', 'missing'], { restValue: 'MISSING' });

    expect(dictWriter.writeRow({ present: null })).toBe(',MISSING\n');
  });

  it('adds stateful this package-compatible line numbers to dictionary output', () => {
    const dictWriter = new CsvDictWriter(['name'], { lineNumbers: true });

    expect(dictWriter.fieldNames).toEqual(['line_number', 'name']);
    expect(dictWriter.writeHeader()).toBe('line_number,name\n');
    expect(dictWriter.writeRows([{ name: 'Ada' }, { name: 'Grace' }])).toBe('1,Ada\n2,Grace\n');
  });

  it('round-trips records through bounded-memory streams', async () => {
    const encoded = collectBytes(
      writeCsvStream(
        toAsyncRows([
          ['a', 'b'],
          ['1', '2'],
        ]),
      ),
    );
    const output = await encoded;
    const parsed: string[][] = [];
    for await (const row of readCsvStream(toAsyncBytes(output))) parsed.push(row);

    expect(output.toString('utf8')).toBe('a,b\n1,2\n');
    expect(parsed).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('sniffs a bounded stream prefix and replays every sampled byte', async () => {
    let releaseInput: () => void = () => undefined;
    const inputReleased = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('a;b\nx');
      await inputReleased;
      yield Buffer.from(';y\n');
    }

    const iterator = readCsvStream(input(), {
      escapechar: '\\',
      sniffLimit: 4,
    })[Symbol.asyncIterator]();
    try {
      await expect(iterator.next()).resolves.toEqual({
        value: ['a', 'b'],
        done: false,
      });
      releaseInput();
      await expect(iterator.next()).resolves.toEqual({
        value: ['x', 'y'],
        done: false,
      });
      await expect(iterator.next()).resolves.toEqual({ value: undefined, done: true });
    } finally {
      releaseInput();
      await iterator.return?.();
    }
  });

  it('honors the lowercase unlimited snifflimit alias in streams', async () => {
    const input = 'name;score\nAda;10\n';
    const options = { snifflimit: -1 } as const;

    await expect(collectRows(readCsvStream(toChunkedBytes(input, 1), options))).resolves.toEqual(
      readCsv(input, options),
    );
    expect(readCsv(input, options)).toEqual([
      ['name', 'score'],
      ['Ada', '10'],
    ]);
  });

  it('rejects a sniffed stream delimiter matching the escape character', async () => {
    await expect(
      collectRows(
        readCsvStream(toChunkedBytes('a;b\n1;2\n', 1), {
          escapechar: ';',
          sniffLimit: -1,
        }),
      ),
    ).rejects.toThrow('ValueError: bad delimiter or escapechar value');
  });

  it('keeps numbered multiline streaming reads identical to buffered reads', async () => {
    const input = '"h\n1",b\n"x\ny",2\nz\n';
    const options = { lineNumbers: true };
    const streamed: string[][] = [];

    for await (const row of readCsvStream(toChunkedBytes(input, 1), options)) {
      streamed.push(row);
    }

    expect(streamed).toEqual(readCsv(input, options));
    expect(streamed).toEqual([
      ['1', 'h\n1', 'b'],
      ['3', 'x\ny', '2'],
      ['4', 'z'],
    ]);
  });

  it('uses physical record endings for escaped CRLF stream line numbers', async () => {
    const input = 'a\\\r\nb,c\r\n';
    const options = { escapechar: '\\', lineNumbers: true } as const;
    const streamed = await collectRows(readCsvStream(toChunkedBytes(input, 1), options));

    expect(streamed.map(([lineNumber]) => lineNumber)).toEqual(
      readCsv(input, options).map(([lineNumber]) => lineNumber),
    );
    expect(streamed.map(([lineNumber]) => lineNumber)).toEqual(['line_numbers', '1']);
  });

  it('keeps quoted CRLF text-mode stream line numbers aligned with buffered reads', async () => {
    const input = '"h\r\nx",c\r\n"d\r\ny",z\r\n';
    const options = { escapechar: '\\', lineNumbers: true, stdinTextMode: true } as const;
    const streamed = await collectRows(readCsvStream(toChunkedBytes(input, 1), options));

    expect(streamed).toEqual(readCsv(input, options));
    expect(streamed).toEqual([
      ['1', 'h\n\nx', 'c'],
      ['3', 'd\n\ny', 'z'],
    ]);
  });

  it('does not count the synthetic newline from a trailing escape', async () => {
    const input = 'h\\';
    const options = { escapechar: '\\', lineNumbers: true } as const;
    const streamed = await collectRows(readCsvStream(toChunkedBytes(input, 1), options));

    expect(streamed).toEqual(readCsv(input, options));
    expect(streamed).toEqual([['line_numbers', 'h\n']]);
  });

  it('keeps raw, file, and stdin newline modes identical in buffered and streaming reads', async () => {
    const input = '"a\r\nb",c\r\n"x\ry",z\r\n';

    for (const { options, expected } of [
      {
        options: {},
        expected: [
          ['a\r\nb', 'c'],
          ['x\ry', 'z'],
        ],
      },
      {
        options: { stdinTextMode: false },
        expected: [
          ['a\nb', 'c'],
          ['x\ny', 'z'],
        ],
      },
      {
        options: { stdinTextMode: true },
        expected: [
          ['a\n\nb', 'c'],
          ['x\ny', 'z'],
        ],
      },
    ] as const) {
      const streamed: string[][] = [];
      for await (const row of readCsvStream(toChunkedBytes(input, 1), options)) {
        streamed.push(row);
      }

      expect(streamed).toEqual(readCsv(input, options));
      expect(streamed).toEqual(expected);
    }

    for (const options of [
      { lineNumbers: true },
      { lineNumbers: true, stdinTextMode: false },
      { lineNumbers: true, stdinTextMode: true },
    ]) {
      const streamed = await collectRows(readCsvStream(toChunkedBytes(input, 1), options));
      expect(streamed).toEqual(readCsv(input, options));
    }
  });

  it('aligns numbered streams after skipped multiline input', async () => {
    const input = '"skip\nmetadata",x\n"h\n1",b\nx,2\n';

    for (const options of [
      { lineNumbers: true, skipLines: 1 },
      { header: false, lineNumbers: true, skipLines: 1 },
    ]) {
      const streamed: string[][] = [];
      for await (const row of readCsvStream(toChunkedBytes(input, 1), options)) {
        streamed.push(row);
      }

      expect(streamed).toEqual(readCsv(input, options));
    }
  });

  it('does not enforce stream field limits on skipped records', async () => {
    const input = 'oversized\nh\nx\n';
    const options = { lineNumbers: true, maxfieldsize: 1, skipLines: 1 };
    const streamed: string[][] = [];

    for await (const row of readCsvStream(toChunkedBytes(input, 1), options)) {
      streamed.push(row);
    }

    expect(streamed).toEqual(readCsv(input, options));
  });

  it('keeps exact buffered and streaming field-limit diagnostics aligned', async () => {
    const input = 'metadata\nh\n"a\nb"\n';
    const options = { maxfieldsize: 2, skipLines: 1 } as const;
    const message =
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 3. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.';

    expect(() => readCsv(input, options)).toThrow(message);
    await expect(collectRows(readCsvStream(toChunkedBytes(input, 1), options))).rejects.toThrow(
      message,
    );
  });

  it('keeps numbered streaming writes identical to buffered writes', async () => {
    const rows = [
      ['name', 'score'],
      ['Ada', 10],
      ['Grace', 20],
    ] as const;
    const options = { lineNumbers: true };

    const streamed = await collectBytes(writeCsvStream(toAsyncRows(rows), options));

    expect(streamed.toString('utf8')).toBe(writeCsv(rows, options));
    expect(streamed.toString('utf8')).toBe('line_number,name,score\n1,Ada,10\n2,Grace,20\n');
  });

  it.each([
    { options: { quoting: 2 }, rows: [['x', 1]] },
    { options: { doublequote: false, escapechar: '\\' }, rows: [['a"b']] },
    { options: { quoting: 3, escapechar: '\\' }, rows: [['a,b', 'line\nvalue']] },
    { options: { addBom: true }, rows: [['a'], ['b']] },
  ] as const)(
    'keeps streaming writer dialect output identical to buffered output %#',
    async ({ options, rows }) => {
      const streamed = await collectBytes(writeCsvStream(toAsyncRows(rows), options));

      expect(streamed.toString('utf8')).toBe(writeCsv(rows, options));
    },
  );

  it('keeps QUOTE_NONNUMERIC streaming reads identical to buffered reads', async () => {
    const input = '"name",1,2.5\n';
    const streamed: string[][] = [];
    for await (const row of readCsvStream(toAsyncBytes(Buffer.from(input)), { quoting: 2 })) {
      streamed.push(row);
    }

    expect(streamed).toEqual(readCsv(input, { quoting: 2 }));
    expect(streamed).toEqual([['name', '1.0', '2.5']]);
  });
});

async function* toAsyncRows(
  rows: readonly (readonly unknown[])[],
): AsyncIterable<readonly unknown[]> {
  yield* rows;
}

async function* toAsyncBytes(value: Uint8Array): AsyncIterable<Uint8Array> {
  yield value;
}

async function* toChunkedBytes(value: string, size: number): AsyncIterable<Uint8Array> {
  const bytes = Buffer.from(value);
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield bytes.subarray(offset, offset + size);
  }
}

const collectBytes = async (chunks: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const values: Uint8Array[] = [];
  for await (const chunk of chunks) values.push(chunk);
  return Buffer.concat(values);
};

const collectRows = async (rows: AsyncIterable<string[]>): Promise<string[][]> => {
  const values: string[][] = [];
  for await (const row of rows) values.push(row);
  return values;
};
