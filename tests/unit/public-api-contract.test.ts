import { describe, expect, expectTypeOf, it } from 'vitest';

import * as publicApi from '../../src/index.js';
import {
  type CsvErrorCode,
  CsvIoError,
  type CsvObject,
  CsvParseError,
  type CsvParseOptions,
  CsvRangeError,
  type CsvRow,
  CsvSqlError,
  type CsvStringifyOptions,
  CsvTypeError,
  parseCsv,
  parseCsvObjects,
  parseCsvStream,
  stringifyCsv,
  stringifyCsvObjects,
  stringifyCsvStream,
} from '../../src/index.js';

const collectRows = async (rows: AsyncIterable<CsvRow>): Promise<CsvRow[]> => {
  const collected: CsvRow[] = [];
  for await (const row of rows) collected.push(row);
  return collected;
};

const collectText = async (chunks: AsyncIterable<Uint8Array>): Promise<string> => {
  const collected: Uint8Array[] = [];
  for await (const chunk of chunks) collected.push(chunk);
  return Buffer.concat(collected).toString('utf8');
};

const bytes = async function* (text: string): AsyncIterable<Uint8Array> {
  yield Buffer.from(text);
};

const rows = async function* (values: readonly CsvRow[]): AsyncIterable<CsvRow> {
  yield* values;
};

describe('TypeScript-native public API', () => {
  it('uses one naming and option model for buffered CSV', () => {
    const options: CsvParseOptions = {
      delimiter: ';',
      escape: '\\',
      maxFieldSize: 20,
      quote: '"',
      quoteMode: 'minimal',
      sniffLimit: 0,
    };
    const parsed = parseCsv('name;note\nAda;hello\\;world\n', options);

    expect(parsed).toEqual([
      ['name', 'note'],
      ['Ada', 'hello;world'],
    ]);
    expect(stringifyCsv(parsed, { delimiter: ';', quoteMode: 'all' })).toBe(
      '"name";"note"\n"Ada";"hello;world"\n',
    );
    expectTypeOf(parsed).toEqualTypeOf<CsvRow[]>();
    expectTypeOf<CsvStringifyOptions>().toBeObject();
  });

  it('keeps buffered and streaming APIs byte-for-byte aligned', async () => {
    const input = 'name,note\nAda,"line 1\nline 2"\n';
    const parsed = parseCsv(input);

    await expect(collectRows(parseCsvStream(bytes(input)))).resolves.toEqual(parsed);
    await expect(collectText(stringifyCsvStream(rows(parsed)))).resolves.toBe(stringifyCsv(parsed));
  });

  it('provides functional object helpers without stateful reader or writer classes', () => {
    const records = parseCsvObjects('name,score\nAda,10\nGrace,\n');

    expect(records).toEqual([
      { name: 'Ada', score: '10' },
      { name: 'Grace', score: '' },
    ]);
    expect(stringifyCsvObjects(records)).toBe('name,score\nAda,10\nGrace,\n');
    expectTypeOf(records).toEqualTypeOf<CsvObject[]>();
    expect(parseCsvObjects('Ada,10\n', { header: false })).toEqual([{ '1': 'Ada', '2': '10' }]);
    expect(stringifyCsvObjects(records, { header: false })).toBe('Ada,10\nGrace,\n');
    expect(parseCsvObjects('', { header: true })).toEqual([]);
    expect(
      parseCsvObjects('Ada\n', {
        headers: ['name', 'score'],
        missingValue: 'missing',
      }),
    ).toEqual([{ name: 'Ada', score: 'missing' }]);
    expect(() => parseCsvObjects('Ada,10,extra\n', { headers: ['name', 'score'] })).toThrow(
      'line 1 contains 3 cells',
    );
    expect(stringifyCsvObjects([{ name: 'Ada' }], { headers: ['name', 'score'] })).toBe(
      'name,score\nAda,\n',
    );
    expect(parseCsv('a\\,b,c\n', { escape: '\\', doubleQuote: false })).toEqual([['a,b', 'c']]);
  });

  it('exposes stable machine-readable error metadata', () => {
    const errors = [
      new CsvTypeError('ERR_CSV_INVALID_TYPE', 'delimiter must be text', { path: 'delimiter' }),
      new CsvRangeError('ERR_CSV_INVALID_VALUE', 'delimiter must contain one character', {
        path: 'delimiter',
      }),
      new CsvIoError('ERR_CSV_IO', 'input could not be read', { cause: new Error('EIO') }),
      new CsvSqlError('ERR_CSV_SQL', 'query failed'),
    ];

    expect(errors.map(({ code, name, path }) => ({ code, name, path }))).toEqual([
      { code: 'ERR_CSV_INVALID_TYPE', name: 'CsvTypeError', path: 'delimiter' },
      { code: 'ERR_CSV_INVALID_VALUE', name: 'CsvRangeError', path: 'delimiter' },
      { code: 'ERR_CSV_IO', name: 'CsvIoError', path: undefined },
      { code: 'ERR_CSV_SQL', name: 'CsvSqlError', path: undefined },
    ]);
    expect(errors[2]?.cause).toBeInstanceOf(Error);
    expectTypeOf(errors[0].code).toEqualTypeOf<CsvErrorCode>();
  });

  it('exposes parse failures through the stable error contract', () => {
    expect(() => parseCsv('abcdef\n', { maxFieldSize: 3 })).toThrow(CsvParseError);
    try {
      parseCsv('abcdef\n', { maxFieldSize: 3 });
    } catch (error) {
      expect(error).toMatchObject({ code: 'ERR_CSV_PARSE', name: 'CsvParseError' });
    }
  });

  it('does not expose legacy CSV or argv APIs from the core entrypoint', () => {
    for (const removed of [
      'CsvDictReader',
      'CsvDictWriter',
      'readCsv',
      'readCsvStream',
      'runCli',
      'writeCsv',
      'writeCsvStream',
    ]) {
      expect(publicApi).not.toHaveProperty(removed);
    }
  });
});
