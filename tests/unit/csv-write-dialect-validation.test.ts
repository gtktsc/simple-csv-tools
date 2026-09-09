import { describe, expect, it } from 'vitest';

import { type CsvWriteOptions, stringifyCsv } from '@services/parsing/csv';

describe('CSV write dialect validation', () => {
  it('quotes every field in custom quote-all mode', () => {
    expect(stringifyCsv([['a']], { quoting: 1, doublequote: false })).toBe('"a"\n');
  });

  it.each([
    {
      name: 'escapechar matching the default delimiter',
      options: { escapechar: ',' },
      message: 'ValueError: bad delimiter or escapechar value',
    },
    {
      name: 'delimiter matching quotechar',
      options: { delimiter: '|', quotechar: '|' },
      message: 'ValueError: bad delimiter or quotechar value',
    },
    {
      name: 'escapechar matching the default quotechar',
      options: { escapechar: '"' },
      message: 'ValueError: bad escapechar or quotechar value',
    },
    {
      name: 'carriage-return delimiter',
      options: { delimiter: '\r' },
      message: 'ValueError: bad delimiter value',
    },
    {
      name: 'line-feed delimiter',
      options: { delimiter: '\n' },
      message: 'ValueError: bad delimiter value',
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
      name: 'carriage-return quotechar',
      options: { quotechar: '\r' },
      message: 'ValueError: bad quotechar value',
    },
    {
      name: 'line-feed quotechar',
      options: { quotechar: '\n' },
      message: 'ValueError: bad quotechar value',
    },
    {
      name: 'delimiter in record delimiter',
      options: { delimiter: '|', recordDelimiter: 'x|y' },
      message: 'ValueError: bad delimiter or lineterminator value',
    },
    {
      name: 'escapechar in record delimiter',
      options: { escapechar: '#', recordDelimiter: 'x#y' },
      message: 'ValueError: bad escapechar or lineterminator value',
    },
    {
      name: 'quotechar in record delimiter',
      options: { quotechar: '§', recordDelimiter: 'x§y' },
      message: 'ValueError: bad quotechar or lineterminator value',
    },
  ] satisfies Array<{ name: string; options: CsvWriteOptions; message: string }>)(
    'rejects $name',
    ({ options, message }) => {
      expect(errorMessage(() => stringifyCsv([['a', 'b']], options))).toBe(message);
    },
  );

  it.each([
    {
      name: 'delimiter length before escapechar and quotechar length',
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
      name: 'quoting value before escapechar value',
      options: { escapechar: '\n', quoting: 99 },
      message: 'TypeError: bad "quoting" value',
    },
    {
      name: 'delimiter value before escapechar and quotechar values',
      options: { delimiter: '\r', escapechar: '\n', quotechar: '\n' },
      message: 'ValueError: bad delimiter value',
    },
    {
      name: 'delimiter and escapechar conflict before other conflicts',
      options: { delimiter: '|', escapechar: '|', quotechar: '|' },
      message: 'ValueError: bad delimiter or escapechar value',
    },
  ] satisfies Array<{ name: string; options: CsvWriteOptions; message: string }>)(
    'matches validation precedence: $name',
    ({ options, message }) => {
      expect(errorMessage(() => stringifyCsv([['a', 'b']], options))).toBe(message);
    },
  );

  it.each([
    { name: 'space delimiter', options: { delimiter: ' ' }, expected: 'a b\n' },
    { name: 'space escapechar', options: { escapechar: ' ' }, expected: 'a,b\n' },
    { name: 'space quotechar', options: { quotechar: ' ' }, expected: 'a,b\n' },
    { name: 'NUL delimiter', options: { delimiter: '\0' }, expected: 'a\0b\n' },
    { name: 'NUL escapechar', options: { escapechar: '\0' }, expected: 'a,b\n' },
    { name: 'NUL quotechar', options: { quotechar: '\0' }, expected: 'a,b\n' },
    { name: 'Unicode delimiter', options: { delimiter: '😀' }, expected: 'a😀b\n' },
    { name: 'Unicode escapechar', options: { escapechar: '😀' }, expected: 'a,b\n' },
    { name: 'Unicode quotechar', options: { quotechar: '😀' }, expected: 'a,b\n' },
    { name: 'empty record delimiter', options: { recordDelimiter: '' }, expected: 'a,b' },
  ] satisfies Array<{ name: string; options: CsvWriteOptions; expected: string }>)(
    'accepts $name',
    ({ options, expected }) => {
      expect(stringifyCsv([['a', 'b']], options)).toBe(expected);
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
