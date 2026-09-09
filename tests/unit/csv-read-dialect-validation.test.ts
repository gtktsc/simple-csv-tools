import { describe, expect, it } from 'vitest';

import { type CsvDialectOptions, readCsv } from '../../src/api/csv.js';

describe('CSV read dialect validation', () => {
  it.each([
    {
      name: 'escapechar matching the default delimiter',
      options: { escapechar: ',' },
      message: 'ValueError: bad delimiter or escapechar value',
    },
    {
      name: 'escapechar matching an explicit delimiter',
      options: { delimiter: '|', escapechar: '|' },
      message: 'ValueError: bad delimiter or escapechar value',
    },
    {
      name: 'escapechar matching the quotechar',
      options: { quotechar: '#', escapechar: '#' },
      message: 'ValueError: bad escapechar or quotechar value',
    },
    {
      name: 'carriage-return escapechar',
      options: { escapechar: '\r' },
      message: 'ValueError: bad escapechar value',
    },
    {
      name: 'line-feed escapechar',
      options: { escapechar: '\n' },
      message: 'ValueError: bad escapechar value',
    },
    {
      name: 'space escapechar with skipinitialspace',
      options: { escapechar: ' ', skipInitialSpace: true },
      message: 'ValueError: bad escapechar value',
    },
    {
      name: 'tab escapechar with tab-delimited input',
      options: { escapechar: '\t', tabs: true },
      message: 'ValueError: bad delimiter or escapechar value',
    },
    {
      name: 'delimiter matching the quotechar',
      options: { delimiter: '|', quotechar: '|' },
      message: 'ValueError: bad delimiter or quotechar value',
    },
  ] satisfies Array<{ name: string; options: CsvDialectOptions; message: string }>)(
    'rejects $name',
    ({ options, message }) => {
      expect(errorMessage(() => readCsv('a,b\n', options))).toBe(message);
    },
  );

  it.each([
    {
      name: 'delimiter before escapechar and quotechar length',
      options: { delimiter: 'dd', escapechar: 'ee', quotechar: 'qq' },
      message: 'TypeError: "delimiter" must be a unicode character, not a string of length 2',
    },
    {
      name: 'escapechar length before quotechar length and delimiter value',
      options: { delimiter: '\r', escapechar: 'ee', quotechar: 'qq' },
      message:
        'TypeError: "escapechar" must be a unicode character or None, not a string of length 2',
    },
    {
      name: 'quotechar length before escapechar value',
      options: { escapechar: '\n', quotechar: 'qq' },
      message:
        'TypeError: "quotechar" must be a unicode character or None, not a string of length 2',
    },
    {
      name: 'delimiter value before escapechar and quotechar values',
      options: { delimiter: '\r', escapechar: '\n', quotechar: '\n' },
      message: 'ValueError: bad delimiter value',
    },
    {
      name: 'escapechar value before quotechar value',
      options: { escapechar: '\r', quotechar: '\n' },
      message: 'ValueError: bad escapechar value',
    },
    {
      name: 'delimiter and escapechar conflict before other conflicts',
      options: { delimiter: '|', escapechar: '|', quotechar: '|' },
      message: 'ValueError: bad delimiter or escapechar value',
    },
  ] satisfies Array<{ name: string; options: CsvDialectOptions; message: string }>)(
    'matches validation precedence: $name',
    ({ options, message }) => {
      expect(errorMessage(() => readCsv('a,b\n', options))).toBe(message);
    },
  );

  it.each([
    { quoting: -1, message: 'TypeError: bad "quoting" value' },
    { quoting: 6, message: 'TypeError: bad "quoting" value' },
    { quoting: 1.5, message: 'TypeError: "quoting" must be an integer, not float' },
  ])('rejects invalid reader quoting $quoting', ({ quoting, message }) => {
    expect(errorMessage(() => readCsv('a,b\n', { quoting }))).toBe(message);
  });

  it.each([
    [null, 'NoneType'],
    [true, 'bool'],
    ['1', 'str'],
    [{}, 'object'],
  ])('reports the Python-compatible quoting type for %j', (quoting, typeName) => {
    expect(
      errorMessage(() =>
        readCsv('a,b\n', { quoting: quoting as unknown as CsvDialectOptions['quoting'] }),
      ),
    ).toBe(`TypeError: "quoting" must be an integer, not ${typeName}`);
  });

  it.each([
    {
      name: 'character length before quoting',
      options: { delimiter: 'dd', quoting: 6 },
      message: 'TypeError: "delimiter" must be a unicode character, not a string of length 2',
    },
    {
      name: 'quoting before character value',
      options: { delimiter: '\r', quoting: 6 },
      message: 'TypeError: bad "quoting" value',
    },
    {
      name: 'quoting before character conflict',
      options: { delimiter: '|', escapechar: '|', quoting: 6 },
      message: 'TypeError: bad "quoting" value',
    },
  ] satisfies Array<{ name: string; options: CsvDialectOptions; message: string }>)(
    'orders $name consistently',
    ({ options, message }) => {
      expect(errorMessage(() => readCsv('a,b\n', options))).toBe(message);
    },
  );

  it('validates the effective sniffed delimiter', () => {
    expect(
      errorMessage(() =>
        readCsv('a;b\n1;2\n', {
          escapechar: ';',
          sniffLimit: -1,
        }),
      ),
    ).toBe('ValueError: bad delimiter or escapechar value');
  });

  it.each([
    { name: 'NUL', escapechar: '\0' },
    { name: 'BMP Unicode', escapechar: '§' },
    { name: 'astral Unicode', escapechar: '😀' },
  ])('accepts a single-codepoint $name escapechar', ({ escapechar }) => {
    expect(readCsv(`a${escapechar},b,c\n`, { escapechar })).toEqual([['a,b', 'c']]);
  });

  it('accepts a space escapechar when skipinitialspace is disabled', () => {
    expect(readCsv('a ,b,c\n', { escapechar: ' ' })).toEqual([['a,b', 'c']]);
  });

  it.each([
    { name: 'multi-character', delimiter: '||' },
    { name: 'carriage-return', delimiter: '\r' },
    { name: 'line-feed', delimiter: '\n' },
  ])('lets tabs override an invalid $name delimiter', ({ delimiter }) => {
    expect(readCsv('a\tb\n1\t2\n', { delimiter, tabs: true })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('lets an empty supplied delimiter fall back to the default', () => {
    expect(readCsv('a,b\n1,2\n', { delimiter: '' })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('does not compare escapechar against a delimiter ignored by tabs', () => {
    expect(
      readCsv('a|,b\tc\n', {
        delimiter: '|',
        escapechar: '|',
        tabs: true,
      }),
    ).toEqual([['a,b', 'c']]);
  });

  it.each([
    {
      name: 'validates escapechar length after ignoring delimiter length',
      options: { delimiter: '||', escapechar: 'ee', tabs: true },
      message:
        'TypeError: "escapechar" must be a unicode character or None, not a string of length 2',
    },
    {
      name: 'compares escapechar with the effective tab delimiter',
      options: { delimiter: '||', escapechar: '\t', tabs: true },
      message: 'ValueError: bad delimiter or escapechar value',
    },
  ] satisfies Array<{ name: string; options: CsvDialectOptions; message: string }>)(
    '$name',
    ({ options, message }) => {
      expect(errorMessage(() => readCsv('a\tb\n', options))).toBe(message);
    },
  );
});

const errorMessage = (callback: () => unknown): string | undefined => {
  try {
    callback();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return undefined;
};
