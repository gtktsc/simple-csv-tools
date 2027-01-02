import { describe, expect, it } from 'vitest';

import {
  type CsvDialectOptions,
  CsvParseError,
  csvSniffWarning,
  CsvWriteError,
  type CsvWriteOptions,
  parseCsv,
  quoteStringsNumberField,
  rawCsvNumber,
  resolveDelimiter,
  stringifyCsv,
  valueAt,
} from '@services/parsing/csv';
import {
  parseCsvRecordInfoStream,
  parseCsvRecordStream,
  stringifyCsvRecordStream,
} from '@services/parsing/csv-stream';

import { readCsv, readCsvStream, writeCsv, writeCsvStream } from '../../src/api/csv.js';

describe('CSV reader compatibility', () => {
  it('resolves explicit dialect settings before sniffed and default delimiters', () => {
    expect(resolveDelimiter({ tabs: true, delimiter: ';' }, 'a;b\n1;2\n')).toBe('\t');
    expect(resolveDelimiter({ delimiter: ';', snifflimit: -1 }, 'a|b\n1|2\n')).toBe(';');
    expect(resolveDelimiter({ snifflimit: -1 }, 'a|b\n1|2\n')).toBe('|');
    expect(resolveDelimiter({ snifflimit: 0 }, 'a|b\n1|2\n')).toBe(',');
    expect(resolveDelimiter({})).toBe(',');
  });

  it('sniffs after skipped physical lines unless configured otherwise', () => {
    const text = 'metadata:one:two\nname;score\nAda;10\n';

    expect(resolveDelimiter({ snifflimit: -1, skipLines: 1 }, text)).toBe(';');
    expect(
      resolveDelimiter({ snifflimit: -1, skipLines: 1, sniffBeforeSkipLines: true }, text),
    ).toBe(',');
    expect(resolveDelimiter({ snifflimit: 3 }, text)).toBe(',');
  });

  it('sniffs quoted, doubled-quote, and CRLF records without counting embedded delimiters', () => {
    expect(
      resolveDelimiter({ snifflimit: -1 }, '"name, alias";note\r\n"Ada ""A""";"x;y"\r\n'),
    ).toBe(';');
    expect(resolveDelimiter({ snifflimit: -1, skipLines: 2 }, 'only-one-line')).toBe(',');
    expect(resolveDelimiter({ snifflimit: -1 }, 'a,b;c;d\n1,2;3;4\n')).toBe(';');
    expect(resolveDelimiter({ snifflimit: -1 }, 'a,b,c;x\n1,2,3;y\n')).toBe(',');
    expect(resolveDelimiter({ snifflimit: -1, skipLines: 2 }, 'one\r\ntwo\r\na;b\r\n1;2\r\n')).toBe(
      ';',
    );
  });

  it('sniffs delimiters around astral quoted fields and embedded newlines', () => {
    const options = { snifflimit: -1, quotechar: '😀' } as const;

    expect(resolveDelimiter(options, 'a;b\n😀x;y😀;z\n')).toBe(';');
    expect(resolveDelimiter(options, 'a;b\n😀x\ny😀;z\n')).toBe(';');
  });

  it('universal-normalizes explicit file input before bounded sniffing', () => {
    expect(resolveDelimiter({ snifflimit: 10, stdinTextMode: false }, 'a,b;c\r\n1;2\r\n')).toBe(
      ';',
    );
    expect(csvSniffWarning('a;b;c\r\n1;2\r\n', { snifflimit: 12, stdinTextMode: false })).toContain(
      'could not detect the delimiter',
    );
  });

  it('removes UTF-8 BOM and preserves header/default-header contracts', () => {
    expect(parseCsv('\uFEFFname,score\r\nAda,10\r\n')).toEqual({
      headers: ['name', 'score'],
      rows: [['Ada', '10']],
      defaultHeaders: false,
    });
    expect(parseCsv('\uFEFFA,B\n', { noHeaderRow: true })).toEqual({
      headers: ['a', 'b'],
      rows: [['A', 'B']],
      defaultHeaders: true,
    });
    expect(parseCsv('', { noHeaderRow: true })).toEqual({
      headers: [],
      rows: [],
      defaultHeaders: true,
    });
  });

  it.each([
    { options: {}, input: ' a,  b," c"\n', expected: [['a', 'b', ' c']] },
    { options: { quoting: 3 }, input: ' a,  b\n', expected: [['a', 'b']] },
    { options: { noDoublequote: true }, input: ' "a",  b\n', expected: [['a', 'b']] },
    { options: { quoting: 2 }, input: ' "a",  1\n', expected: [['a', '1.0']] },
    { options: { quoting: 4 }, input: ' "a",  1\n', expected: [['a', '1.0']] },
  ] satisfies Array<{ options: CsvDialectOptions; input: string; expected: string[][] }>)(
    'implements skipInitialSpace at record and field starts %#',
    ({ options, input, expected }) => {
      expect(readCsv(input, { ...options, skipInitialSpace: true })).toEqual(expected);
    },
  );

  it('implements QUOTE_NONE escapes for delimiters, newlines, and escape characters', () => {
    expect(readCsv('a\\,b,c\\\nd,e\\\\f\n', { quoting: 3, escapechar: '\\' })).toEqual([
      ['a,b', 'c\nd', 'e\\f'],
    ]);
  });

  it('implements QUOTE_NONNUMERIC and QUOTE_STRINGS numeric conversion', () => {
    const input = '"name",1,2.50,,""\n';

    expect(readCsv(input, { quoting: 2 })).toEqual([['name', '1.0', '2.5', '', '']]);
    expect(readCsv(input, { quoting: 4 })).toEqual([['name', '1.0', '2.5', '', '']]);
    expect(() => readCsv('name,not-a-number\n', { quoting: 2 })).toThrow(
      "ValueError: could not convert string to float: 'name'",
    );
  });

  it('implements QUOTE_NOTNULL reads with string/null normalization', () => {
    expect(readCsv('"name",1,,""\n', { quoting: 5 })).toEqual([['name', '1', '', '']]);
  });

  it('implements no-doublequote and explicit escapechar parsing', () => {
    expect(readCsv('"a""b",c\n', { noDoublequote: true, escapechar: '\\' })).toEqual([
      ['a"b"', 'c'],
    ]);
    expect(readCsv('"a\\"b",c\n', { escapechar: '\\' })).toEqual([['a"b', 'c']]);
    expect(readCsv('a,"b""c"\n')).toEqual([['a', 'b"c']]);
  });

  it.each([
    { name: 'QUOTE_MINIMAL outside quotes', input: 'a\\', options: {}, expected: [['a\n']] },
    { name: 'QUOTE_MINIMAL inside quotes', input: '"a\\', options: {}, expected: [['a\n']] },
    {
      name: 'no-doublequote inside quotes',
      input: '"a\\',
      options: { noDoublequote: true },
      expected: [['a\n']],
    },
    { name: 'QUOTE_NONE', input: '"a\\', options: { quoting: 3 }, expected: [['"a\n']] },
    {
      name: 'QUOTE_NONNUMERIC outside quotes',
      input: '1\\',
      options: { quoting: 2 },
      expected: [['1.0']],
    },
    {
      name: 'QUOTE_NONNUMERIC inside quotes',
      input: '"a\\',
      options: { quoting: 2 },
      expected: [['a\n']],
    },
    {
      name: 'QUOTE_STRINGS outside quotes',
      input: '1\\',
      options: { quoting: 4 },
      expected: [['1.0']],
    },
    {
      name: 'QUOTE_STRINGS inside quotes',
      input: '"a\\',
      options: { quoting: 4 },
      expected: [['a\n']],
    },
  ] satisfies Array<{
    name: string;
    input: string;
    options: CsvDialectOptions;
    expected: string[][];
  }>)('synthesizes an LF for a dangling escape in $name', ({ input, options, expected }) => {
    expect(readCsv(input, { ...options, escapechar: '\\' })).toEqual(expected);
  });

  it('distinguishes a dangling escape from escaped physical newlines', () => {
    const options = { escapechar: '\\' } as const;

    expect(readCsv('a\\', options)).toEqual([['a\n']]);
    expect(readCsv('a\\\n', options)).toEqual([['a\n']]);
    expect(readCsv('a\\\r', options)).toEqual([['a\r']]);
    expect(readCsv('a\\\r\n', options)).toEqual([['a\r']]);
    expect(readCsv('"a\\\r\n', options)).toEqual([['a\r\n']]);
    expect(readCsv('a\\\\', options)).toEqual([['a\\']]);
    expect(readCsv('a§', { escapechar: '§' })).toEqual([['a\n']]);
    expect(readCsv('a😀', { escapechar: '😀' })).toEqual([['a\n']]);
  });

  it('covers QUOTE_NONE skipped lines, CRLF, bare-CR errors, and unterminated final records', () => {
    expect(
      readCsv('skip,me\r\n a\\,b,c\\\nd', {
        quoting: 3,
        escapechar: '\\',
        skipInitialSpace: true,
        skipLines: 1,
      }),
    ).toEqual([['a,b', 'c\nd']]);
    expect(() => readCsv('a,b\n1,2\r3,4', { quoting: 3, stdinTextMode: true })).toThrow(
      CsvParseError,
    );
    expect(readCsv('a,b\r\n1,2\r\n', { quoting: 3 })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(readCsv('', { quoting: 3 })).toEqual([]);
  });

  it('covers no-doublequote skipped lines, escapes, quoted CRLF, and final records', () => {
    expect(
      readCsv('skip,me\r\n "a\\"b\r\nc",d', {
        noDoublequote: true,
        escapechar: '\\',
        skipInitialSpace: true,
        skipLines: 1,
        stdinTextMode: false,
      }),
    ).toEqual([['a"b\nc', 'd']]);
    expect(() => readCsv('a,b\n1,2\r3,4', { noDoublequote: true, stdinTextMode: true })).toThrow(
      CsvParseError,
    );
    expect(readCsv('', { noDoublequote: true })).toEqual([]);
    expect(readCsv('"a\nb"\n', { noDoublequote: true })).toEqual([['a\nb']]);
    expect(readCsv('"a\r\nb"\r\n', { noDoublequote: true, stdinTextMode: true })).toEqual([
      ['a\n\nb'],
    ]);
  });

  it.each([2, 4] as const)(
    'covers quoting mode %s escapes, doubled quotes, skipped rows, CRLF, and final records',
    (quoting) => {
      expect(
        readCsv('skip,0\r\n "a\\"b""c\r\nd", 1', {
          quoting,
          escapechar: '\\',
          skipInitialSpace: true,
          skipLines: 1,
          stdinTextMode: false,
        }),
      ).toEqual([['a"b"c\nd', '1.0']]);
      expect(() => readCsv('"a",1\n"b",2\r3', { quoting, stdinTextMode: true })).toThrow(
        CsvParseError,
      );
      expect(readCsv('', { quoting })).toEqual([]);
      expect(readCsv('"a\nb"\n', { quoting })).toEqual([['a\nb']]);
      expect(readCsv('"a\r\nb"\r\n', { quoting, stdinTextMode: true })).toEqual([['a\n\nb']]);
    },
  );

  it.each([
    { quoting: 3 },
    { noDoublequote: true },
    { quoting: 2 },
    { quoting: 4 },
  ] satisfies CsvDialectOptions[])(
    'preserves blank records and discards a final skipped record %#',
    (options) => {
      expect(readCsv('\n', options)).toEqual([[]]);
      expect(readCsv('skip', { ...options, skipLines: 1 })).toEqual([]);
    },
  );

  it('preserves text-mode CRLF behavior inside quoted fields', () => {
    expect(readCsv('a,"b\r\nc"\r\n', { stdinTextMode: true })).toEqual([['a', 'b\n\nc']]);
  });

  it('accepts blank records, unterminated quotes, and all newline forms in non-strict mode', () => {
    expect(readCsv('a,b\n\n1,2\n')).toEqual([['a', 'b'], [], ['1', '2']]);
    expect(readCsv('a,"b\nc\n')).toEqual([['a', 'b\nc\n']]);
    expect(readCsv('a,"b\r\nc"\r\nd,e\rf,g\n')).toEqual([
      ['a', 'b\r\nc'],
      ['d', 'e'],
      ['f', 'g'],
    ]);
  });

  it('reports stdin bare-CR failures with successfully parsed records', () => {
    let error: unknown;
    try {
      readCsv('a,b\n1,2\r3,4\n', { stdinTextMode: true });
    } catch (caught: unknown) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CsvParseError);
    expect(error).toMatchObject({
      message:
        "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
      records: [['a', 'b']],
    });
  });

  it('reports field-size limit on the reader-relative physical line after skipped input', () => {
    expect(() => parseCsv('metadata\nn\nlong\n', { skipLines: 1, maxfieldsize: 3 })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 2.',
    );
  });

  it.each([2, 4] as const)('orders field limits and conversions in quoting mode %s', (quoting) => {
    const errorFor = (input: string, maxfieldsize: number): CsvParseError => {
      let error: unknown;
      try {
        readCsv(input, { quoting, maxfieldsize });
      } catch (caught: unknown) {
        error = caught;
      }
      expect(error).toBeInstanceOf(CsvParseError);
      return error as CsvParseError;
    };
    const fieldSizeMessage = (limit: number, line: number): string =>
      `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${limit} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.`;

    expect(errorFor('"h"\nabc\n', 2)).toMatchObject({
      message: fieldSizeMessage(2, 2),
      records: [['h']],
    });
    expect(errorFor('\uFEFF"h"\nabc\n', 2)).toMatchObject({
      message: fieldSizeMessage(2, 2),
      records: [['h']],
    });
    expect(errorFor('"a","b"\nx,1234\n', 3)).toMatchObject({
      message: "ValueError: could not convert string to float: 'x'",
      records: [['a', 'b']],
    });
    expect(errorFor('"a","b"\n1234,x\n', 3)).toMatchObject({
      message: fieldSizeMessage(3, 2),
      records: [['a', 'b']],
    });
    expect(errorFor('"a"\n1\n1234\nx\n', 3)).toMatchObject({
      message: fieldSizeMessage(3, 3),
      records: [['a'], ['1.0']],
    });
    expect(errorFor('"a"\n1\nx\n1234\n', 3)).toMatchObject({
      message: "ValueError: could not convert string to float: 'x'",
      records: [['a'], ['1.0']],
    });
    expect(errorFor('"h"\na\\', 1)).toMatchObject({
      message: fieldSizeMessage(1, 2),
      records: [['h']],
    });
  });

  it.each([
    {},
    { quoting: 3 },
    { noDoublequote: true },
    { quoting: 2 },
    { quoting: 4 },
  ] satisfies CsvDialectOptions[])('orders field limits and stdin newline errors %#', (options) => {
    const header = options.quoting === 2 || options.quoting === 4 ? '"h"\n' : 'h\n';
    const errorFor = (input: string): CsvParseError => {
      let error: unknown;
      try {
        readCsv(input, { ...options, maxfieldsize: 3, stdinTextMode: true });
      } catch (caught: unknown) {
        error = caught;
      }
      expect(error).toBeInstanceOf(CsvParseError);
      return error as CsvParseError;
    };

    expect(errorFor(`${header}long\n1,2\r3,4`)).toMatchObject({
      message:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 2. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.',
      records: [['h']],
    });
    expect(errorFor(`${header}1,2\r3,4\nlong`)).toMatchObject({
      message:
        "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
      records: [['h']],
    });
  });

  it.each([
    { input: '"a\nb",c\n', maxfieldsize: 1, line: 1 },
    { input: '"a\nb",c\n', maxfieldsize: 2, line: 2 },
    { input: 'h\n"a\nbc"\n', maxfieldsize: 2, line: 3 },
    { input: 'h\r\n"a\r\nbc"\r\n', maxfieldsize: 2, line: 3, stdinTextMode: false },
    { input: 'h\r\n"a\r\nbc"\r\n', maxfieldsize: 2, line: 2, stdinTextMode: true },
    { input: 'h\n😀😀\n', maxfieldsize: 1, line: 2 },
    { input: 'h\na\n', maxfieldsize: 0, line: 1 },
    { input: 'h\na\n', maxfieldsize: -1, line: 1 },
  ])(
    'locates decoded field overflow on physical line $line %#',
    ({ input, maxfieldsize, line, stdinTextMode }) => {
      expect(() => parseCsv(input, { maxfieldsize, stdinTextMode })).toThrow(
        `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${maxfieldsize} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.`,
      );
    },
  );

  it('counts decoded characters instead of CSV syntax toward field limits', () => {
    expect(parseCsv('"a""b"\n', { maxfieldsize: 3 }).headers).toEqual(['a"b']);
    expect(parseCsv('"a\\"b"\n', { escapechar: '\\', maxfieldsize: 3 }).headers).toEqual(['a"b']);
    expect(parseCsv('""\n', { maxfieldsize: -1 }).headers).toEqual(['']);
    expect(parseCsv('  a\n', { skipInitialSpace: true, maxfieldsize: 1 }).headers).toEqual(['a']);
    expect(() => parseCsv('"a"\n', { quoting: 3, maxfieldsize: 2 })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 1.',
    );
    expect(() => parseCsv('"a""b"\n', { maxfieldsize: 2 })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 1.',
    );
    expect(() => parseCsv('"a\\"b"\n', { escapechar: '\\', maxfieldsize: 2 })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 1.',
    );
  });

  it('excludes the UTF-8 BOM from the first field-size limit', () => {
    expect(parseCsv('\uFEFFa\n', { maxfieldsize: 1 }).headers).toEqual(['a']);
  });

  it('counts and normalizes embedded CRLF differently for raw, file, and stdin input', () => {
    const input = 'h\r\n"a\r\nb"\r\n';

    expect(parseCsv(input)).toEqual({
      headers: ['h'],
      rows: [['a\r\nb']],
      defaultHeaders: false,
    });
    expect(() => parseCsv(input, { maxfieldsize: 3 })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 3.',
    );
    expect(parseCsv(input, { maxfieldsize: 3, stdinTextMode: false })).toEqual({
      headers: ['h'],
      rows: [['a\nb']],
      defaultHeaders: false,
    });
    expect(() => parseCsv(input, { maxfieldsize: 3, stdinTextMode: true })).toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 3.',
    );
  });

  it.each([
    {
      options: {},
      input: '"metadata\na,b\n1,2\n',
      expected: [
        ['a', 'b'],
        ['1', '2'],
      ],
    },
    {
      options: { quoting: 3 },
      input: '"metadata\na,b\n1,2\n',
      expected: [
        ['a', 'b'],
        ['1', '2'],
      ],
    },
    {
      options: { noDoublequote: true },
      input: '"metadata\na,b\n1,2\n',
      expected: [
        ['a', 'b'],
        ['1', '2'],
      ],
    },
    {
      options: { quoting: 2 },
      input: '"metadata\n"a","b"\n1,2\n',
      expected: [
        ['a', 'b'],
        ['1.0', '2.0'],
      ],
    },
    {
      options: { quoting: 4 },
      input: '"metadata\n"a","b"\n1,2\n',
      expected: [
        ['a', 'b'],
        ['1.0', '2.0'],
      ],
    },
  ] satisfies Array<{ options: CsvDialectOptions; input: string; expected: string[][] }>)(
    'drops skipped physical lines before interpreting quotes %#',
    ({ options, input, expected }) => {
      expect(readCsv(input, { ...options, skipLines: 1 })).toEqual(expected);
    },
  );

  it.each([
    { name: 'default', input: 'h\n ', options: {} },
    { name: 'QUOTE_NONE', input: 'h\n ', options: { quoting: 3 } },
    { name: 'no-doublequote', input: 'h\n ', options: { noDoublequote: true } },
    { name: 'QUOTE_NONNUMERIC', input: '"h"\n ', options: { quoting: 2 } },
  ] satisfies Array<{ name: string; input: string; options: CsvDialectOptions }>)(
    'preserves a trailing whitespace-only record with skipinitialspace: $name',
    ({ input, options }) => {
      expect(readCsv(input, { ...options, skipInitialSpace: true })).toHaveLength(2);
      expect(readCsv(input, { ...options, skipInitialSpace: true }).at(-1)).toEqual(['']);
    },
  );

  it('keeps escape characters literal immediately after a closing doubled-quote field', () => {
    const input = '"a"\\x\n';

    expect(readCsv(input, { escapechar: '\\' })).toEqual([['a\\x']]);
    expect(readCsv('"a"\\\\x\n', { escapechar: '\\' })).toEqual([['a\\x']]);
    expect(readCsv(input, { escapechar: '\\', noDoublequote: true })).toEqual([['ax']]);
    expect(readCsv(input, { escapechar: '\\', quoting: 2 })).toEqual([['a\\x']]);
  });

  it('parses astral quote characters in every buffered quoted-field parser', () => {
    const input = '😀a,b😀,c\n';

    expect(readCsv(input, { quotechar: '😀' })).toEqual([['a,b', 'c']]);
    expect(readCsv(input, { quotechar: '😀', noDoublequote: true })).toEqual([['a,b', 'c']]);
    expect(readCsv('😀a,b😀,1\n', { quotechar: '😀', quoting: 2 })).toEqual([['a,b', '1.0']]);
    expect(readCsv('😀a\nb😀,c\n', { quotechar: '😀' })).toEqual([['a\nb', 'c']]);
  });

  it.each([
    ['delimiter', { delimiter: '||' }, false],
    ['quotechar', { quotechar: "''" }, true],
    ['escapechar', { escapechar: '\\\\' }, true],
  ] satisfies Array<[string, CsvDialectOptions, boolean]>)(
    'rejects multi-character %s',
    (name, options, allowNone) => {
      expect(() => readCsv('a,b\n', options)).toThrow(
        `TypeError: "${name}" must be a unicode character${allowNone ? ' or None' : ''}, not a string of length 2`,
      );
    },
  );

  it('warns only when the input seems to use another delimiter', () => {
    const warning =
      'simple-csv-tools: warning: could not detect the delimiter, using ",". Set it with -d, or pass -y 0 to skip detection.\n';
    expect(csvSniffWarning('a;b\n1;2;3\n', { snifflimit: -1 })).toBe(warning);
    expect(csvSniffWarning('a\tb\n1\n', {})).toBe(warning);
    for (const text of ['', 'a,b\n1,2\n', 'single-column\n', 'full name\nAda Lovelace\n']) {
      expect(csvSniffWarning(text, { snifflimit: -1 })).toBe('');
    }
    expect(csvSniffWarning('a;b\n1\n', { snifflimit: 0 })).toBe('');
    expect(csvSniffWarning('a;b\n1\n', { delimiter: ',' })).toBe('');
    expect(csvSniffWarning('meta;x\na,b\n', { sniffBeforeSkipLines: true, skipLines: 1 })).toBe(
      warning,
    );
    expect(csvSniffWarning('meta;x\na,b\n', { skipLines: 1 })).toBe('');
  });

  it('does not split words or times at spaces and colons', () => {
    expect(resolveDelimiter({ snifflimit: -1 }, 'full name,born on\nAda King,10 Dec\n')).toBe(',');
    expect(resolveDelimiter({ snifflimit: -1 }, 'start at\n10:30 am\n')).toBe(',');
  });

  it('normalizes numeric fields and missing indexes without lossy coercion', () => {
    expect(quoteStringsNumberField('01')).toBe('1.0');
    expect(quoteStringsNumberField('1e2')).toBe('100.0');
    expect(quoteStringsNumberField('')).toBe('');
    expect(() => quoteStringsNumberField(' ')).toThrow('could not convert string to float');
    expect(quoteStringsNumberField('Infinity')).toBe('inf');
    expect(quoteStringsNumberField('-nan')).toBe('nan');
    expect(quoteStringsNumberField('-0')).toBe('-0.0');
    expect(quoteStringsNumberField('1e-6')).toBe('1e-06');
    expect(quoteStringsNumberField('1e20')).toBe('1e+20');
    expect(valueAt(['present'], 0)).toBe('present');
    expect(valueAt(['present'], 2)).toBe('');
  });
});

describe('CSV writer compatibility', () => {
  const row = ['s', 1, null, '', 'a,b', 'a"b', 'a\nb'] as const;

  it.each([
    { quoting: 0, expected: 's,1,,,"a,b","a""b","a\nb"\n' },
    { quoting: 1, expected: '"s","1","","","a,b","a""b","a\nb"\n' },
    { quoting: 2, expected: '"s",1,"","","a,b","a""b","a\nb"\n' },
    { quoting: 3, escapechar: '\\', expected: 's,1,,,a\\,b,a\\"b,a\\\nb\n' },
    { quoting: 4, expected: '"s",1,,"","a,b","a""b","a\nb"\n' },
    { quoting: 5, expected: '"s","1",,"","a,b","a""b","a\nb"\n' },
  ] satisfies Array<CsvWriteOptions & { expected: string }>)(
    'matches quoting mode $quoting',
    ({ expected, ...options }) => {
      expect(writeCsv([row], options)).toBe(expected);
    },
  );

  it('preserves non-Error values thrown by scalar coercion', () => {
    const thrown = 'coercion failed';
    const value = {
      toString: () => {
        // JavaScript permits throwing non-Error values. Verify they pass through unchanged.
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw thrown;
      },
    };
    let error: unknown;

    try {
      stringifyCsv([[value]]);
    } catch (caught: unknown) {
      error = caught;
    }

    expect(error).toBe(thrown);
  });

  it('preserves raw numeric spelling for QUOTE_NONNUMERIC', () => {
    expect(stringifyCsv([[rawCsvNumber('1e200'), '1e200']], { quoting: 2 })).toBe(
      '1e200,"1e200"\n',
    );
  });

  it('escapes quote and escape characters when doublequote is disabled', () => {
    expect(stringifyCsv([['a"b\\c']], { doublequote: false, escapechar: '\\' })).toBe(
      'a\\"b\\\\c\n',
    );
  });

  it('supports custom quote, delimiter, record delimiter, and BOM', () => {
    expect(
      stringifyCsv([['a;b', 'line\rvalue']], {
        delimiter: ';',
        quotechar: "'",
        recordDelimiter: '\r\n',
        addBom: true,
      }),
    ).toBe("\uFEFF'a;b';'line\nvalue'\r\n");
    expect(stringifyCsv([['a', '']], { quoting: 1, addBom: true })).toBe('\uFEFF"a",""\n');
  });

  it('treats every custom record-delimiter character as special', () => {
    expect(stringifyCsv([['aXb', 'aYb', 'ab']], { recordDelimiter: 'XY' })).toBe(
      '"aXb","aYb",abXY',
    );
  });

  it('always escapes carriage returns and line feeds in quote-none mode', () => {
    const carriageReturnValue = { toString: () => 'a\rb' };

    expect(
      stringifyCsv([[carriageReturnValue, 'a\nb']], {
        quoting: 3,
        escapechar: '\\',
        recordDelimiter: 'X',
      }),
    ).toBe('a\\\rb,a\\\nbX');
  });

  it('reports writer errors with output completed before the bad row', () => {
    let error: unknown;
    try {
      stringifyCsv([['ok'], ['a,b']], { quoting: 3, addBom: true });
    } catch (caught: unknown) {
      error = caught;
    }

    expect(error).toBeInstanceOf(CsvWriteError);
    expect(error).toMatchObject({
      message: 'Error: need to escape, but no escapechar set',
      output: '\uFEFFok\n',
    });
    expect((error as CsvWriteError).cause).toBeInstanceOf(CsvWriteError);
  });

  it('rejects invalid output dialect characters', () => {
    expect(() => stringifyCsv([['a']], { delimiter: '||' })).toThrow(
      'TypeError: "delimiter" must be a unicode character, not a string of length 2',
    );
    expect(() => stringifyCsv([['a']], { quotechar: "''" })).toThrow(
      'TypeError: "quotechar" must be a unicode character or None, not a string of length 2',
    );
  });
});

describe('CSV stream compatibility', () => {
  it.each([
    { input: '\uFEFFa,b\r\n1,2\r\n', options: {} },
    { input: 'a|"b|c"\n1|2\n', options: { delimiter: '|' } },
    { input: '"name",1,2.50,,""\n', options: { quoting: 2 } },
    { input: '"name",1,2.50,,""\n', options: { quoting: 4 } },
    { input: 'a,b\n1,2\n', options: { quoting: 3 } },
    { input: ' a,  b," c"\n', options: { skipInitialSpace: true } },
  ] satisfies Array<{ input: string; options: CsvDialectOptions }>)(
    'matches buffered reads for supported dialect %#',
    async ({ input, options }) => {
      expect(await collectRecords(readCsvStream(chunkedBytes(input, 2), options))).toEqual(
        readCsv(input, options),
      );
    },
  );

  it('matches buffered blank-record semantics', async () => {
    const input = 'a,b\n\n   \n""\n1,2\n';
    const options = { skipInitialSpace: true };

    expect(readCsv(input, options)).toEqual([['a', 'b'], [], [''], [''], ['1', '2']]);
    expect(await collectRecords(readCsvStream(chunkedBytes(input, 1), options))).toEqual(
      readCsv(input, options),
    );
  });

  it('reports physical line information across chunked quoted records', async () => {
    const records = await collectInfo(parseCsvRecordInfoStream(chunkedBytes('a,"b\nc"\n1,2\n', 1)));

    expect(records).toEqual([
      { record: ['a', 'b\nc'], line: 2 },
      { record: ['1', '2'], line: 3 },
    ]);
  });

  it('keeps explicit escapes and doubled quotes compatible while checking stdin newlines', async () => {
    await expect(
      collectRecords(
        parseCsvRecordStream(chunkedBytes('"a\\bc",d\n', 1), {
          escapechar: '\\',
          stdinTextMode: true,
        }),
      ),
    ).resolves.toEqual([['abc', 'd']]);
    await expect(
      collectRecords(
        parseCsvRecordStream(chunkedBytes('"c""d",e\n', 1), {
          stdinTextMode: true,
        }),
      ),
    ).resolves.toEqual([['c"d', 'e']]);
    const combinedInput = '"a\\"b\r\nc""d",e\r\n';
    const combinedOptions = {
      escapechar: '\\',
      stdinTextMode: true,
    } as const;
    const combinedRecords = await collectRecords(
      parseCsvRecordStream(chunkedBytes(combinedInput, 1), combinedOptions),
    );

    expect(combinedRecords).toEqual(readCsv(combinedInput, combinedOptions));
    expect(combinedRecords).toEqual([['a"b\n\nc"d', 'e']]);
  });

  it.each([1, 2, 64])('frames escaped physical lines across chunk size %s', async (chunkSize) => {
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('a\\\nb,c\n', chunkSize), { escapechar: '\\' }),
      ),
    ).resolves.toEqual([{ record: ['a\nb', 'c'], line: 2 }]);
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('"a\\\nb",c\n', chunkSize), { escapechar: '\\' }),
      ),
    ).resolves.toEqual([{ record: ['a\nb', 'c'], line: 2 }]);
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('a\\\r\nb,c\r\n', chunkSize), { escapechar: '\\' }),
      ),
    ).resolves.toEqual([
      { record: ['a\r'], line: 1 },
      { record: ['b', 'c'], line: 2 },
    ]);
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('a\\\n"b\nc",d\nx,y\n', chunkSize), {
          escapechar: '\\',
        }),
      ),
    ).resolves.toEqual([
      { record: ['a\n"b'], line: 2 },
      { record: ['c"', 'd'], line: 3 },
      { record: ['x', 'y'], line: 4 },
    ]);
  });

  it.each([1, 2, 64])(
    'does not let an escape after a closing quote swallow a record boundary %s',
    async (chunkSize) => {
      await expect(
        collectRecords(
          parseCsvRecordStream(chunkedBytes('"a"\\\nb\n', chunkSize), { escapechar: '\\' }),
        ),
      ).resolves.toEqual([['a\\'], ['b']]);
    },
  );

  it('parses astral quotes through the explicit-escape stream path', async () => {
    await expect(
      collectRecords(
        parseCsvRecordStream(chunkedBytes('😀a,b\nc😀,d\n', 1), {
          quotechar: '😀',
          escapechar: '\\',
        }),
      ),
    ).resolves.toEqual([['a,b\nc', 'd']]);
  });

  it.each([
    { name: 'default', input: 'h\n ', options: { skipInitialSpace: true } },
    { name: 'quote-none', input: 'h\n ', options: { quoting: 3, skipInitialSpace: true } },
    {
      name: 'no-doublequote',
      input: 'h\n ',
      options: { noDoublequote: true, skipInitialSpace: true },
    },
    { name: 'quote-nonnumeric', input: '"h"\n ', options: { quoting: 2, skipInitialSpace: true } },
    {
      name: 'explicit escape',
      input: 'h\n ',
      options: { escapechar: '\\', skipInitialSpace: true },
    },
  ] satisfies Array<{ name: string; input: string; options: CsvDialectOptions }>)(
    'preserves a trailing whitespace-only stream record in $name mode',
    async ({ input, options }) => {
      const records = await collectRecords(parseCsvRecordStream(chunkedBytes(input, 1), options));

      expect(records).toHaveLength(2);
      expect(records.at(-1)).toEqual(['']);
    },
  );

  it.each([1, 2, 64])(
    'synthesizes dangling-escape LF without advancing stream line %s',
    async (chunkSize) => {
      const input = 'h\nv\\';
      const options = { escapechar: '\\' } as const;

      await expect(
        collectInfo(parseCsvRecordInfoStream(chunkedBytes(input, chunkSize), options)),
      ).resolves.toEqual([
        { record: ['h'], line: 1 },
        { record: ['v\n'], line: 2 },
      ]);
      await expect(
        collectRecords(readCsvStream(chunkedBytes(input, chunkSize), options)),
      ).resolves.toEqual(readCsv(input, options));
    },
  );

  it('preserves BOM and multibyte escape characters across byte chunks', async () => {
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('\uFEFFa§\nb,c\n', 1), { escapechar: '§' }),
      ),
    ).resolves.toEqual([{ record: ['a\nb', 'c'], line: 2 }]);
    await expect(
      collectInfo(parseCsvRecordInfoStream(chunkedBytes('\uFEFF', 1), { escapechar: '§' })),
    ).resolves.toEqual([]);
    await expect(
      collectInfo(
        parseCsvRecordInfoStream(chunkedBytes('\uFEFF😀,x', 1), {
          escapechar: '§',
          maxfieldsize: 1,
        }),
      ),
    ).resolves.toEqual([{ record: ['😀', 'x'], line: 1 }]);
  });

  it('yields completed escaped records before later stream failures', async () => {
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('a,b\n');
      throw new Error('escaped input failed');
    }

    const iterator = parseCsvRecordInfoStream(input(), { escapechar: '\\' })[
      Symbol.asyncIterator
    ]();

    await expect(iterator.next()).resolves.toEqual({
      value: { record: ['a', 'b'], line: 1 },
      done: false,
    });
    await expect(iterator.next()).rejects.toThrow('escaped input failed');
  });

  it('yields completed escaped records before later text-mode newline errors', async () => {
    const iterator = parseCsvRecordInfoStream(chunkedBytes('a,b\n1,2\r3,4\n', 1), {
      escapechar: '\\',
      stdinTextMode: true,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({
      value: { record: ['a', 'b'], line: 1 },
      done: false,
    });
    await expect(iterator.next()).rejects.toThrow(
      "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
    );
  });

  it('rejects a multi-character delimiter consistently with buffered reads', async () => {
    await expect(
      collectRecords(parseCsvRecordStream(chunkedBytes('a||b\n', 2), { delimiter: '||' })),
    ).rejects.toThrow(
      'TypeError: "delimiter" must be a unicode character, not a string of length 2',
    );
  });

  it('yields valid records before reporting an exact later field-size failure', async () => {
    const iterator = parseCsvRecordStream(chunkedBytes('a,b\nlong,c\n', 2), { maxfieldsize: 3 })[
      Symbol.asyncIterator
    ]();

    await expect(iterator.next()).resolves.toEqual({ value: ['a', 'b'], done: false });
    await expect(iterator.next()).rejects.toMatchObject({
      message:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 2. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.',
    });
  });

  it.each([undefined, '\\'] as const)(
    'orders stream field limits and numeric conversions with escapechar %s',
    async (escapechar) => {
      const options = { quoting: 2, maxfieldsize: 3, escapechar } as const;
      const fieldFirst = parseCsvRecordStream(chunkedBytes('"h"\n1\n1234,x\n', 1), options)[
        Symbol.asyncIterator
      ]();

      await expect(fieldFirst.next()).resolves.toEqual({ value: ['h'], done: false });
      await expect(fieldFirst.next()).resolves.toEqual({ value: ['1.0'], done: false });
      await expect(fieldFirst.next()).rejects.toMatchObject({
        message:
          'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 3. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.',
      });

      const conversionFirst = parseCsvRecordStream(chunkedBytes('"h"\n1\nx,1234\n', 1), options)[
        Symbol.asyncIterator
      ]();

      await expect(conversionFirst.next()).resolves.toEqual({ value: ['h'], done: false });
      await expect(conversionFirst.next()).resolves.toEqual({ value: ['1.0'], done: false });
      await expect(conversionFirst.next()).rejects.toMatchObject({
        message: "ValueError: could not convert string to float: 'x'",
      });
    },
  );

  it('orders escaped stream field limits before later stdin newline errors', async () => {
    const options = {
      escapechar: '\\',
      maxfieldsize: 3,
      stdinTextMode: true,
    } as const;
    const iterator = parseCsvRecordStream(chunkedBytes('h\nlong,1\r3,4\n', 1), options)[
      Symbol.asyncIterator
    ]();

    await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
    await expect(iterator.next()).rejects.toMatchObject({
      message:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 2. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.',
    });
  });

  it.each([
    { input: '"a\nb",c\n', maxfieldsize: 1, line: 1, first: undefined },
    { input: '"a\nb",c\n', maxfieldsize: 2, line: 2, first: undefined },
    { input: 'h\n"a\nbc"\n', maxfieldsize: 2, line: 3, first: ['h'] },
    { input: 'h\r\n"a\r\nbc"\r\n', maxfieldsize: 2, line: 3, first: ['h'], stdinTextMode: false },
    { input: 'h\r\n"a\r\nbc"\r\n', maxfieldsize: 2, line: 2, first: ['h'], stdinTextMode: true },
    { input: 'h\n😀😀\n', maxfieldsize: 1, line: 2, first: ['h'] },
  ])(
    'streams decoded field overflow on physical line $line %#',
    async ({ input, maxfieldsize, line, first, stdinTextMode }) => {
      const iterator = parseCsvRecordStream(chunkedBytes(input, 1), {
        maxfieldsize,
        stdinTextMode,
      })[Symbol.asyncIterator]();
      if (first) {
        await expect(iterator.next()).resolves.toEqual({ value: first, done: false });
      }
      await expect(iterator.next()).rejects.toMatchObject({
        message: `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${maxfieldsize} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.`,
      });
    },
  );

  it('reports stream field limits relative to physically skipped input', async () => {
    const iterator = parseCsvRecordStream(chunkedBytes('metadata\nh\n"a\nb"\n', 1), {
      skipLines: 1,
      maxfieldsize: 2,
    })[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toEqual({ value: ['h'], done: false });
    await expect(iterator.next()).rejects.toMatchObject({
      message:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 3. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.',
    });
  });

  it('normalizes stream CRLF fields after enforcing source-specific limits', async () => {
    const input = 'h\r\n"a\r\nb"\r\n';

    expect(
      await collectRecords(
        parseCsvRecordStream(chunkedBytes(input, 1), {
          maxfieldsize: 3,
          stdinTextMode: false,
        }),
      ),
    ).toEqual([['h'], ['a\nb']]);
    expect(
      await collectRecords(
        parseCsvRecordStream(chunkedBytes(input, 1), {
          maxfieldsize: 4,
          stdinTextMode: true,
        }),
      ),
    ).toEqual([['h'], ['a\n\nb']]);
  });

  it.each([1, 2, 3, 64])(
    'accepts stdin CRLF delimiters across chunk size %s',
    async (chunkSize) => {
      const input = 'h\r\n"a\r\nb"\r\n';

      await expect(
        collectRecords(
          parseCsvRecordStream(chunkedBytes(input, chunkSize), {
            maxfieldsize: 4,
            stdinTextMode: true,
          }),
        ),
      ).resolves.toEqual([['h'], ['a\n\nb']]);
    },
  );

  it.each([1, 2, 3, 64])('rejects true stdin bare CR across chunk size %s', async (chunkSize) => {
    const input = 'h,k\n1,2\r3,4\n';

    await expect(
      collectRecords(
        parseCsvRecordStream(chunkedBytes(input, chunkSize), {
          stdinTextMode: true,
        }),
      ),
    ).rejects.toThrow(
      "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
    );
  });

  it('rejects true stdin bare CR with QUOTE_NONE', async () => {
    await expect(
      collectRecords(
        parseCsvRecordStream(chunkedBytes('h,k\n1,2\r3,4\n', 1), {
          quoting: 3,
          stdinTextMode: true,
        }),
      ),
    ).rejects.toThrow(
      "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
    );
  });

  it('drops skipped physical lines across chunk and CRLF boundaries before parsing', async () => {
    const input = '"metadata\r\na,b\r\n1,2\r\n';

    expect(
      await collectRecords(parseCsvRecordStream(chunkedBytes(input, 1), { skipLines: 1 })),
    ).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it.each([
    { input: '"metadata\r\na,b\r\n1,2\r\n', chunkSize: 64 },
    { input: '"metadata\ra,b\r1,2\r', chunkSize: 1 },
    { input: '"metadata\ra,b\r1,2\r', chunkSize: 64 },
  ])('drops CR and CRLF skipped lines across chunk shape %#', async ({ input, chunkSize }) => {
    expect(
      await collectRecords(parseCsvRecordStream(chunkedBytes(input, chunkSize), { skipLines: 1 })),
    ).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it.each([undefined, '\\'])(
    'closes input when a stream consumer stops early with escapechar %s',
    async (escapechar) => {
      let closed = false;
      async function* input(): AsyncIterable<Uint8Array> {
        try {
          yield Buffer.from('a,b\n');
          yield Buffer.from('1,2\n');
        } finally {
          closed = true;
        }
      }

      const iterator = parseCsvRecordStream(input(), { escapechar })[Symbol.asyncIterator]();
      await expect(iterator.next()).resolves.toEqual({ value: ['a', 'b'], done: false });
      await iterator.return?.();

      expect(closed).toBe(true);
    },
  );

  it('propagates input failures without hanging the parser pipeline', async () => {
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('a,b\n');
      throw new Error('input failed');
    }

    const iterator = parseCsvRecordStream(input())[Symbol.asyncIterator]();
    await expect(iterator.next()).rejects.toThrow('input failed');
  });

  it.each([
    { options: { quoting: 2 }, rows: [['x', 1, null]] },
    { options: { quoting: 4 }, rows: [['x', 1, null, '']] },
    { options: { quoting: 5 }, rows: [['x', 1, null, '']] },
    { options: { doublequote: false, escapechar: '\\' }, rows: [['a"b']] },
    { options: { quoting: 3, escapechar: '\\' }, rows: [['a,b', 'line\nvalue']] },
    { options: { addBom: true }, rows: [['a'], ['b']] },
  ] as const)('matches buffered writes for dialect %#', async ({ options, rows }) => {
    const output = await collectBytes(writeCsvStream(asyncRows(rows), options));

    expect(output.toString('utf8')).toBe(writeCsv(rows, options));
  });

  it('yields completed output before a later streaming writer failure', async () => {
    const iterator = writeCsvStream(asyncRows([['ok'], ['a,b']]), { quoting: 3 })[
      Symbol.asyncIterator
    ]();

    await expect(iterator.next()).resolves.toMatchObject({
      value: Buffer.from('ok\n'),
      done: false,
    });
    await expect(iterator.next()).rejects.toMatchObject({
      name: 'CsvWriteError',
      message: 'Error: need to escape, but no escapechar set',
      output: '',
    });
  });

  it('exposes the low-level stringifier as Uint8Array chunks', async () => {
    const output = await collectBytes(
      stringifyCsvRecordStream(
        asyncRows([
          ['a', 'b'],
          ['1', '2'],
        ]),
        {
          delimiter: '|',
          record_delimiter: '\r\n',
        },
      ),
    );

    expect(output.toString('utf8')).toBe('a|b\r\n1|2\r\n');
  });

  it('normalizes carriage returns at buffered and streaming compat writer boundaries', async () => {
    const rows = [['a\rb', 'a\r\nb']] as const;
    const streamed = await collectBytes(stringifyCsvRecordStream(asyncRows(rows)));

    expect(stringifyCsv(rows)).toBe('"a\nb","a\n\nb"\n');
    expect(streamed.toString('utf8')).toBe('"a\nb","a\n\nb"\n');
  });

  it('propagates low-level stringifier input failures without hanging', async () => {
    async function* rows(): AsyncIterable<readonly unknown[]> {
      yield ['a', 'b'];
      throw new Error('rows failed');
    }

    await expect(collectBytes(stringifyCsvRecordStream(rows()))).rejects.toThrow('rows failed');
  });
});

async function* chunkedBytes(value: string, size: number): AsyncIterable<Uint8Array> {
  const bytes = Buffer.from(value);
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield bytes.subarray(offset, offset + size);
  }
}

async function* asyncRows(
  rows: readonly (readonly unknown[])[],
): AsyncIterable<readonly unknown[]> {
  yield* rows;
}

const collectRecords = async (records: AsyncIterable<string[]>): Promise<string[][]> => {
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

const collectBytes = async (chunks: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const output: Uint8Array[] = [];
  for await (const chunk of chunks) output.push(chunk);
  return Buffer.concat(output);
};
