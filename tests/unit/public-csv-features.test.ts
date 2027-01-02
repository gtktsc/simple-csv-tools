import { describe, expect, expectTypeOf, it } from 'vitest';

import {
  type CsvObject,
  CsvParseError,
  CsvRangeError,
  type CsvScalar,
  parseCsv,
  parseCsvObjects,
  parseCsvObjectStream,
  parseCsvStream,
  stringifyCsv,
  stringifyCsvObjects,
  stringifyCsvObjectStream,
  stringifyCsvStream,
} from '../../src/index.js';

const collect = async <T>(source: AsyncIterable<T>): Promise<T[]> => {
  const items: T[] = [];
  for await (const item of source) items.push(item);
  return items;
};

const text = async (source: AsyncIterable<Uint8Array>): Promise<string> =>
  Buffer.concat(await collect(source)).toString('utf8');

/** Every split of the input into two chunks, so a rule cannot depend on chunk borders. */
const chunks = (input: string, size: number): Uint8Array[] => {
  const bytes = Buffer.from(input);
  return Array.from({ length: Math.ceil(bytes.length / size) }, (_value, index) =>
    bytes.subarray(index * size, (index + 1) * size),
  );
};

const failure = async (action: () => unknown): Promise<unknown> => {
  try {
    await action();
  } catch (error) {
    return error;
  }
  return undefined;
};

describe('parse options', () => {
  it.each([
    ['comma', 'a,b\n1,2\n'],
    ['semicolon', 'a;b\n1;2\n'],
    ['tab', 'a\tb\n1\t2\n'],
    ['pipe', 'a|b\n1|2\n'],
  ])('detects a %s with delimiter auto', async (_name, input) => {
    const expected = [
      ['a', 'b'],
      ['1', '2'],
    ];
    expect(parseCsv(input, { delimiter: 'auto' })).toEqual(expected);
    await expect(collect(parseCsvStream(chunks(input, 1), { delimiter: 'auto' }))).resolves.toEqual(
      expected,
    );
  });

  it('detects the delimiter of a header that is longer than the sample', async () => {
    const header = Array.from({ length: 400 }, (_value, index) => `long column name ${index}`);
    const input = `${header.join(';')}\n${header.map(() => '1').join(';')}\n`;
    expect(parseCsv(input, { delimiter: 'auto' }).map((row) => row.length)).toEqual([400, 400]);
    const rows = await collect(parseCsvStream([input], { delimiter: 'auto' }));
    expect(rows.map((row) => row.length)).toEqual([400, 400]);
  });

  it('detects a delimiter when the sample ends at a line break inside a cell', () => {
    for (const shift of [-1, 0, 1]) {
      const input = `note;id\n"${'x'.repeat(4086 + shift)}\nmore, text";1\ny;2\n`;
      expect(parseCsv(input, { delimiter: 'auto' }).map((row) => row.length)).toEqual([2, 2, 2]);
    }
  });

  it('does not take a space or a colon for a delimiter', () => {
    const input = 'full name,start time\nJan Kowalski,10:30 May\nAnna Nowak,11:45 Jun\n';
    expect(parseCsv(input, { delimiter: 'auto' })[1]).toEqual(['Jan Kowalski', '10:30 May']);
    expect(parseCsv('full name\nJan Kowalski\n', { delimiter: 'auto' })).toEqual([
      ['full name'],
      ['Jan Kowalski'],
    ]);
    expect(parseCsv('a;b\n1;2\n', { delimiter: 'auto', sniffLimit: -1 })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('trims cells and leaves out empty records', async () => {
    const input = ' a , b \n , \n\n 1 ,2\n';
    const options = { skipEmptyRows: true, trim: true };
    const expected = [
      ['a', 'b'],
      ['1', '2'],
    ];
    expect(parseCsv(input, options)).toEqual(expected);
    await expect(collect(parseCsvStream(chunks(input, 3), options))).resolves.toEqual(expected);
    expect(parseCsvObjects(input, options)).toEqual([{ a: '1', b: '2' }]);
    expect(parseCsv('a\n\n', { trim: true })).toEqual([['a'], []]);
  });

  it('accepts text chunks, also when a surrogate pair is split', async () => {
    const input = 'name\n😀\n';
    const split = input.indexOf('😀') + 1;
    const expected = [['name'], ['😀']];
    await expect(
      collect(parseCsvStream([input.slice(0, split), input.slice(split)])),
    ).resolves.toEqual(expected);
    await expect(
      collect(parseCsvStream([Buffer.from('name\n'), '😀', Buffer.from('\n')])),
    ).resolves.toEqual(expected);
    await expect(collect(parseCsvStream(['a\n', '\uD83D']))).resolves.toEqual([['a'], ['\uFFFD']]);
  });
});

describe('strict parsing', () => {
  const cases: ReadonlyArray<readonly [string, string, number]> = [
    ['a,b\n1,"2\n3,4\n', 'the quoted cell that starts on line 2 is never closed', 2],
    ['a,b\n"1"x,2\n', 'line 2 has text after a closing quote', 2],
    ['a,b\n"1\n2",2\n3\n', 'line 4 has 1 cells, expected 2', 4],
    ['a,b\r\n1,2,3\r\n', 'line 2 has 3 cells, expected 2', 2],
    ['a,b\r1,2\r\r1', 'line 4 has 1 cells, expected 2', 4],
  ];

  it.each(cases)('rejects %j', async (input, message, line) => {
    const actions = [
      () => parseCsv(input, { strict: true }),
      () => collect(parseCsvStream(chunks(input, 1), { strict: true })),
      () => collect(parseCsvStream(chunks(input, 64), { strict: true })),
      () => parseCsvObjects(input, { strict: true }),
    ];
    for (const action of actions) {
      const error = await failure(action);
      expect(error).toBeInstanceOf(CsvParseError);
      expect(error).toMatchObject({ code: 'ERR_CSV_PARSE', line, message });
    }
  });

  it('counts skipped lines', async () => {
    const options = { skipLines: 2, strict: true };
    const input = 'note\n"open\na,b\n1\n';
    expect(await failure(() => parseCsv(input, options))).toMatchObject({ line: 4 });
    expect(await failure(() => collect(parseCsvStream([input], options)))).toMatchObject({
      line: 4,
    });
  });

  it.each([
    ['quotes, blank lines, and a byte-order mark', '\uFEFF"a","b"\n\n"1 ""x""","2\r\n3"\n', {}],
    ['a last record without a line break', 'a,b\n1,2', {}],
    ['escape characters', 'a,b\n\\"1,x\\,y\n"1\\"2",3\n', { escape: '\\' }],
    ['spaces after delimiters', 'a, "b"\n1, "2,3"\n', { skipInitialSpace: true }],
    ['quotes without a meaning', 'a,b\n"1,2\n', { quoteMode: 'none' }],
    ['quotes inside plain cells', 'a,b\n5" pipe,2\n', {}],
  ] as const)('accepts %s', async (_name, input, options) => {
    const expected = parseCsv(input, options);
    expect(parseCsv(input, { ...options, strict: true })).toEqual(expected);
    await expect(
      collect(parseCsvStream(chunks(input, 1), { ...options, strict: true })),
    ).resolves.toEqual(expected);
  });

  it('treats a doubled quote as an error when doubling is off', () => {
    expect(() => parseCsv('a\n"1""2"\n', { doubleQuote: false, strict: true })).toThrow(
      'line 2 has text after a closing quote',
    );
  });

  it('accepts a record that ends with an escaped carriage return', async () => {
    const options = { quoteMode: 'none', escape: '\\', strict: true } as const;
    const rows = [
      ['a', 'b\r'],
      ['c', 'd'],
    ];
    const input = stringifyCsv(rows, { quoteMode: 'none', escape: '\\' });
    expect(parseCsv(input, options)).toEqual(rows);
    await expect(collect(parseCsvStream([input], options))).resolves.toEqual(rows);
  });

  it('stays tolerant by default', () => {
    expect(parseCsv('a,b\n1,"2\n')).toEqual([
      ['a', 'b'],
      ['1', '2\n'],
    ]);
  });
});

describe('typed objects', () => {
  it('converts values only when nothing is lost', () => {
    const input = [
      'value',
      '42',
      '-1.5',
      '1e3',
      'TRUE',
      'false',
      '007',
      '+48',
      '9007199254740993',
      '123456789012345678.5',
      '1e999',
      '1.000000000000000001',
      '1234567890123456.1',
      '1e-400',
      '1e-310',
      '0.00',
      '2027-01-02',
      '""',
    ].join('\n');
    const objects = parseCsvObjects(`${input}\n`, { cast: true });
    expect(objects.map(({ value }) => value)).toEqual([
      42,
      -1.5,
      1000,
      true,
      false,
      '007',
      '+48',
      '9007199254740993',
      '123456789012345678.5',
      '1e999',
      '1.000000000000000001',
      '1234567890123456.1',
      '1e-400',
      '1e-310',
      0,
      '2027-01-02',
      null,
    ]);
    expectTypeOf(objects).toEqualTypeOf<Array<Record<string, CsvScalar>>>();
    const cast = objects.length > 0;
    expectTypeOf(parseCsvObjects(input, { cast })).toEqualTypeOf<typeof objects>();
  });

  it('passes the position to a cast function', async () => {
    const input = 'name,age\nAda,36\nAlan\n';
    const options = {
      cast: (
        value: string,
        { column, header, row }: { column: number; header: string; row: number },
      ) => `${row}:${column}:${header}=${value}`,
      missingValue: 'none',
    };
    const expected = [
      { name: '0:0:name=Ada', age: '0:1:age=36' },
      { name: '1:0:name=Alan', age: 'none' },
    ];
    const objects = parseCsvObjects(input, options);
    expect(objects).toEqual(expected);
    expectTypeOf(objects).toEqualTypeOf<Array<Record<string, string | null>>>();
    await expect(collect(parseCsvObjectStream([input], options))).resolves.toEqual(expected);
  });

  it('keeps text by default', () => {
    const objects = parseCsvObjects('a\n1\n', { cast: false });
    expect(objects).toEqual([{ a: '1' }]);
    expectTypeOf(objects).toEqualTypeOf<CsvObject[]>();
  });
});

describe('object headers', () => {
  const input = 'id,name,name,name_2\n1,a,b,c\n';

  it('can rename repeated headers to keep every value', async () => {
    const expected = [{ id: '1', name: 'a', name_3: 'b', name_2: 'c' }];
    const options = { duplicateHeaders: 'rename' } as const;
    expect(parseCsvObjects(input, options)).toEqual(expected);
    await expect(collect(parseCsvObjectStream(chunks(input, 2), options))).resolves.toEqual(
      expected,
    );
  });

  it('renames thousands of repeated headers quickly', () => {
    const [object] = parseCsvObjects(`${','.repeat(30_000)}\n${'x,'.repeat(30_000)}x\n`, {
      duplicateHeaders: 'rename',
    });
    expect(Object.keys(object)).toHaveLength(30_001);
    expect(object._30001).toBe('x');
  });

  it('keeps the last value of a repeated header or rejects it', () => {
    expect(() => parseCsvObjects(input, { duplicateHeaders: 'error' })).toThrow(
      new CsvRangeError('ERR_CSV_INVALID_VALUE', 'Duplicate CSV header: name', {
        column: 3,
        path: 'headers',
      }),
    );
    const last = [{ id: '1', name: 'b', name_2: 'c' }];
    expect(parseCsvObjects(input)).toEqual(last);
    expect(parseCsvObjects(input, { duplicateHeaders: 'last' })).toEqual(last);
  });

  it('maps names and leaves out columns', () => {
    expect(
      parseCsvObjects(' ID ,Secret,Name\n1,x,Ada\n', {
        mapHeader: (name, column) => (column === 1 ? null : name.trim().toLowerCase()),
      }),
    ).toEqual([{ id: '1', name: 'Ada' }]);
  });

  it('names columns by position without a header', async () => {
    expect(parseCsvObjects('1,2\n3\n', { header: false })).toEqual([
      { 1: '1', 2: '2' },
      { 1: '3', 2: null },
    ]);
    await expect(collect(parseCsvObjectStream(['1,2\n3\n'], { header: false }))).resolves.toEqual([
      { 1: '1', 2: '2' },
      { 1: '3' },
    ]);
    await expect(
      collect(parseCsvObjectStream(['1,2\n'], { headers: ['a', 'b'] })),
    ).resolves.toEqual([{ a: '1', b: '2' }]);
  });

  it('reports the physical line of a row that is too wide', async () => {
    const wide = 'skipped\na,b\n"1\n1",2\n\n1,2,3\n';
    const expected = { line: 6, message: 'line 6 contains 3 cells for 2 headers' };
    const options = { skipLines: 1 };
    expect(await failure(() => parseCsvObjects(wide, options))).toMatchObject(expected);
    expect(
      await failure(() => collect(parseCsvObjectStream(chunks(wide, 1), options))),
    ).toMatchObject(expected);
    expect(parseCsvObjects(wide, { ...options, extraColumns: 'ignore' })).toHaveLength(2);
    const windows = wide.replaceAll('\n', '\r\n');
    expect(await failure(() => parseCsvObjects(windows, options))).toMatchObject(expected);
    expect(
      await failure(() => collect(parseCsvObjectStream(chunks(windows, 1), options))),
    ).toMatchObject(expected);
  });
});

describe('serialization', () => {
  it('writes JavaScript values', async () => {
    const rows = [
      [1, 10n, true, null, undefined],
      [new Date(0), new Date(Number.NaN), { a: [1] }, { toJSON: () => undefined }, 'x'],
    ];
    const expected = '1,10,true,,\n1970-01-01T00:00:00.000Z,,"{""a"":[1]}",,x\n';
    expect(stringifyCsv(rows)).toBe(expected);
    await expect(text(stringifyCsvStream(rows))).resolves.toBe(expected);
    expect(stringifyCsv([[1, 10n, 'x']], { quoteMode: 'non-numeric' })).toBe('1,10,"x"\n');
    expect(stringifyCsv([[1n, true, false, null, "it's"]], { quoteMode: 'all' })).toBe(
      '"1","true","false","","it\'s"\n',
    );
    expect(stringifyCsv([["it's"]], { quote: "'", quoteMode: 'all' })).toBe("'it''s'\n");
    expect(stringifyCsv([[new URL('https://example.com/a')]])).toBe('https://example.com/a\n');
  });

  it('never writes an empty cell as a blank line', () => {
    for (const quoteMode of ['minimal', 'all', 'non-numeric', 'strings', 'not-null'] as const) {
      const output = stringifyCsv([['a'], [null], ['b']], { quoteMode });
      expect(parseCsv(output)).toEqual([['a'], [''], ['b']]);
    }
    expect(stringifyCsvObjects([{ a: null, b: 'x' }], { quoteMode: 'not-null' })).toBe(
      '"a","b"\n"","x"\n',
    );
  });

  it('keeps carriage returns inside cells', () => {
    const rows = [['a\r\nb', 'c\rd']];
    expect(stringifyCsv(rows)).toBe('"a\r\nb","c\rd"\n');
    expect(parseCsv(stringifyCsv(rows))).toEqual(rows);
  });

  it('escapes text that a spreadsheet would run', () => {
    const cells = ['=1+1', '+cmd', '-5', '-2+3', '@SUM(A1)', '\tx', 'a=b', '＝1'];
    expect(stringifyCsv([cells], { escapeFormulas: true })).toBe(
      "'=1+1,'+cmd,-5,'-2+3,'@SUM(A1),'\tx,a=b,'＝1\n",
    );
    expect(stringifyCsv([cells])).toBe('=1+1,+cmd,-5,-2+3,@SUM(A1),\tx,a=b,＝1\n');
  });

  it('reads class getters but not the methods that every object has', () => {
    class Person {
      first = 'Ada';
      get initial(): string {
        return this.first.charAt(0);
      }
    }
    expect(stringifyCsvObjects([new Person()], { headers: ['initial', 'first'] })).toBe(
      'initial,first\nA,Ada\n',
    );
    expect(stringifyCsvObjects([{ a: 1 }], { headers: ['a', 'toString', 'constructor'] })).toBe(
      'a,toString,constructor\n1,,\n',
    );
  });

  it('streams objects with the columns of the first one', async () => {
    const people = [
      { name: 'Ada', age: 36 },
      { age: 41, name: 'Alan' },
    ];
    await expect(text(stringifyCsvObjectStream(people))).resolves.toBe(
      'name,age\nAda,36\nAlan,41\n',
    );
    await expect(text(stringifyCsvObjectStream(people, { header: false }))).resolves.toBe(
      'Ada,36\nAlan,41\n',
    );
    await expect(text(stringifyCsvObjectStream(people, { headers: ['age'] }))).resolves.toBe(
      'age\n36\n41\n',
    );
    await expect(text(stringifyCsvObjectStream([], { headers: ['age'] }))).resolves.toBe('age\n');
    await expect(text(stringifyCsvObjectStream([{ a: 1 }, { a: 2, b: 3 }]))).rejects.toThrow(
      'Object key "b" is missing from the first object; list every column in headers',
    );
  });
});
