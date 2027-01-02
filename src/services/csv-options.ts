import type { CsvDialectOptions, CsvWriteOptions } from '@csv-types/csv';
import type {
  CsvParseOptions,
  CsvQuoteMode,
  CsvRow,
  CsvStringifyOptions,
} from '@csv-types/public-csv';
import { isEmptyRow } from '@services/csv-cells';

const quoteModeValues: Readonly<Record<CsvQuoteMode, number>> = {
  minimal: 0,
  all: 1,
  'non-numeric': 2,
  none: 3,
  strings: 4,
  'not-null': 5,
};

const autoSniffLimit = 4096;

/**
 * Maps public parse options to the parser dialect.
 *
 * @param {CsvParseOptions} options - Public parse options.
 * @returns {CsvDialectOptions} Parser dialect.
 */
export const parserDialect = (options: CsvParseOptions): CsvDialectOptions => {
  const auto = options.delimiter === 'auto';
  return {
    delimiter: auto ? undefined : options.delimiter,
    quotechar: options.quote,
    escapechar: options.escape,
    quoting: options.quoteMode === undefined ? undefined : quoteModeValues[options.quoteMode],
    noDoublequote: options.doubleQuote === undefined ? undefined : !options.doubleQuote,
    skipInitialSpace: options.skipInitialSpace,
    skipLines: options.skipLines,
    sniffLimit: auto ? (options.sniffLimit ?? autoSniffLimit) : options.sniffLimit,
    sniffBeforeSkipLines: options.sniffBeforeSkipLines,
    maxfieldsize: options.maxFieldSize,
    stdinTextMode: options.normalizeLineEndings ? false : undefined,
    strict: options.strict,
  };
};

/**
 * Maps public serialization options to the writer dialect.
 *
 * @param {CsvStringifyOptions} options - Public serialization options.
 * @returns {CsvWriteOptions} Writer dialect.
 */
export const writerDialect = (options: CsvStringifyOptions): CsvWriteOptions => ({
  delimiter: options.delimiter,
  quotechar: options.quote,
  escapechar: options.escape,
  quoting: options.quoteMode === undefined ? undefined : quoteModeValues[options.quoteMode],
  doublequote: options.doubleQuote,
  recordDelimiter: options.recordDelimiter,
  addBom: options.addBom,
  keepCarriageReturns: true,
});

/**
 * Applies the row-level parse options to one record.
 *
 * @param {CsvRow} row - Parsed record.
 * @param {CsvParseOptions} options - Trimming and empty-row rules.
 * @returns {CsvRow | undefined} Resulting record, or undefined when it is left out.
 */
export const shapeRow = (row: CsvRow, options: CsvParseOptions): CsvRow | undefined => {
  const shaped = options.trim ? row.map((cell) => cell.trim()) : row;
  return options.skipEmptyRows && isEmptyRow(shaped) ? undefined : shaped;
};
