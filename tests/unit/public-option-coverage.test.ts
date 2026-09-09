import { describe, expect, it } from 'vitest';

import type { SqlQueryOptions } from '../../src/adapters/sql/index.js';
import type {
  CleanCsvOptions,
  CsvObjectParseOptions,
  CsvObjectStringifyOptions,
  CsvParseOptions,
  CsvStringifyOptions,
  JoinCsvOptions,
  SortCsvOptions,
  StackCsvOptions,
} from '../../src/index.js';

const csvParseOptions = {
  delimiter: true,
  doubleQuote: true,
  escape: true,
  maxFieldSize: true,
  normalizeLineEndings: true,
  quote: true,
  quoteMode: true,
  skipInitialSpace: true,
  skipLines: true,
  sniffBeforeSkipLines: true,
  sniffLimit: true,
} satisfies Record<keyof CsvParseOptions, true>;

const csvStringifyOptions = {
  addBom: true,
  delimiter: true,
  doubleQuote: true,
  escape: true,
  quote: true,
  quoteMode: true,
  recordDelimiter: true,
} satisfies Record<keyof CsvStringifyOptions, true>;

const objectParseOptions = {
  ...csvParseOptions,
  extraColumns: true,
  header: true,
  headers: true,
  missingValue: true,
} satisfies Record<keyof CsvObjectParseOptions, true>;

const objectStringifyOptions = {
  ...csvStringifyOptions,
  header: true,
  headers: true,
} satisfies Record<keyof CsvObjectStringifyOptions, true>;

const transformOptions = {
  clean: { fill: true, trim: true, width: true } satisfies Record<keyof CleanCsvOptions, true>,
  join: { kind: true, leftKey: true, rightKey: true } satisfies Record<keyof JoinCsvOptions, true>,
  sort: { column: true, direction: true, numeric: true } satisfies Record<
    keyof SortCsvOptions,
    true
  >,
  stack: { mode: true } satisfies Record<keyof StackCsvOptions, true>,
};

const sqlOptions = {
  batchSize: true,
  oracleThickMode: true,
} satisfies Record<keyof SqlQueryOptions, true>;

describe('public option coverage maps', () => {
  it('keeps every public option represented by tests and documentation', () => {
    expect({
      csvParseOptions,
      csvStringifyOptions,
      objectParseOptions,
      objectStringifyOptions,
      sqlOptions,
      transformOptions,
    }).toBeTruthy();
  });
});
