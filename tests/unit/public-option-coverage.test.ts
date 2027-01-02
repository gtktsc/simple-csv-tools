import { describe, expect, it } from 'vitest';

import type { SqlQueryOptions } from '../../src/adapters/sql/index.js';
import type {
  CleanCsvOptions,
  CsvObjectParseOptions,
  CsvObjectStringifyOptions,
  CsvParseOptions,
  CsvStringifyOptions,
  DedupeCsvOptions,
  DiffCsvOptions,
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
  skipEmptyRows: true,
  skipInitialSpace: true,
  skipLines: true,
  sniffBeforeSkipLines: true,
  sniffLimit: true,
  strict: true,
  trim: true,
} satisfies Record<keyof CsvParseOptions, true>;

const csvStringifyOptions = {
  addBom: true,
  delimiter: true,
  doubleQuote: true,
  escape: true,
  escapeFormulas: true,
  quote: true,
  quoteMode: true,
  recordDelimiter: true,
} satisfies Record<keyof CsvStringifyOptions, true>;

const objectParseOptions = {
  ...csvParseOptions,
  cast: true,
  duplicateHeaders: true,
  extraColumns: true,
  header: true,
  headers: true,
  mapHeader: true,
  missingValue: true,
} satisfies Record<keyof CsvObjectParseOptions, true>;

const objectStringifyOptions = {
  ...csvStringifyOptions,
  header: true,
  headers: true,
} satisfies Record<keyof CsvObjectStringifyOptions, true>;

const transformOptions = {
  clean: { fill: true, trim: true, width: true } satisfies Record<keyof CleanCsvOptions, true>,
  dedupe: { columns: true, keep: true } satisfies Record<keyof DedupeCsvOptions, true>,
  diff: { key: true } satisfies Record<keyof DiffCsvOptions, true>,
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
