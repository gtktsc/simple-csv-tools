import type { CsvDialectOptions, CsvWriteOptions } from '@csv-types/csv';
import type {
  CsvObject,
  CsvObjectParseOptions,
  CsvObjectStringifyOptions,
  CsvParseOptions,
  CsvQuoteMode,
  CsvRow,
  CsvStringifyOptions,
} from '@csv-types/public-csv';
import { CsvRangeError } from '@services/errors';
import { readCsv, readCsvStream, writeCsv, writeCsvStream } from '@services/legacy-csv';

const quoteModeValues: Readonly<Record<CsvQuoteMode, number>> = {
  minimal: 0,
  all: 1,
  'non-numeric': 2,
  none: 3,
  strings: 4,
  'not-null': 5,
};

const parseOptions = (options: CsvParseOptions): CsvDialectOptions => ({
  delimiter: options.delimiter,
  quotechar: options.quote,
  escapechar: options.escape,
  quoting: options.quoteMode === undefined ? undefined : quoteModeValues[options.quoteMode],
  noDoublequote: options.doubleQuote === undefined ? undefined : !options.doubleQuote,
  skipInitialSpace: options.skipInitialSpace,
  skipLines: options.skipLines,
  sniffLimit: options.sniffLimit,
  sniffBeforeSkipLines: options.sniffBeforeSkipLines,
  maxfieldsize: options.maxFieldSize,
  stdinTextMode: options.normalizeLineEndings ? false : undefined,
});

const stringifyOptions = (options: CsvStringifyOptions): CsvWriteOptions => ({
  delimiter: options.delimiter,
  quotechar: options.quote,
  escapechar: options.escape,
  quoting: options.quoteMode === undefined ? undefined : quoteModeValues[options.quoteMode],
  doublequote: options.doubleQuote,
  recordDelimiter: options.recordDelimiter,
  addBom: options.addBom,
});

/**
 * Parse CSV text into rows, including any header row.
 *
 * @param {string} text - Complete decoded CSV source.
 * @param {CsvParseOptions} options - Dialect, limits, and newline controls.
 * @returns {CsvRow[]} Parsed rows in source order.
 */
export const parseCsv = (text: string, options: CsvParseOptions = {}): CsvRow[] => {
  return readCsv(text, parseOptions(options));
};

/**
 * Serialize CSV rows into text.
 *
 * @param {readonly CsvRow[]} rows - Rows to serialize without mutation.
 * @param {CsvStringifyOptions} options - Dialect, quoting, BOM, and record-delimiter controls.
 * @returns {string} Complete encoded CSV text.
 */
export const stringifyCsv = (
  rows: readonly CsvRow[],
  options: CsvStringifyOptions = {},
): string => {
  return writeCsv(rows, stringifyOptions(options));
};

/**
 * Parse encoded CSV chunks without buffering the complete input.
 *
 * @param {AsyncIterable<Uint8Array>} input - Ordered UTF-8 source chunks.
 * @param {CsvParseOptions} options - Dialect, limits, and newline controls.
 * @returns {AsyncIterable<CsvRow>} Rows emitted as records complete.
 */
export const parseCsvStream = (
  input: AsyncIterable<Uint8Array>,
  options: CsvParseOptions = {},
): AsyncIterable<CsvRow> => {
  return readCsvStream(input, parseOptions(options));
};

/**
 * Serialize rows into encoded CSV chunks without buffering the complete output.
 *
 * @param {AsyncIterable<CsvRow>} rows - Asynchronous row source.
 * @param {CsvStringifyOptions} options - Dialect, quoting, BOM, and delimiter controls.
 * @returns {AsyncIterable<Uint8Array>} UTF-8 chunks in row order.
 */
export const stringifyCsvStream = (
  rows: AsyncIterable<CsvRow>,
  options: CsvStringifyOptions = {},
): AsyncIterable<Uint8Array> => {
  return writeCsvStream(rows, stringifyOptions(options));
};

/**
 * Parse header-first CSV into plain objects.
 *
 * @param {string} text - Complete decoded CSV source.
 * @param {CsvObjectParseOptions} options - Header, ragged-row, and dialect controls.
 * @returns {CsvObject[]} Objects keyed by resolved headers.
 * @throws {CsvRangeError} When strict extra-column handling rejects a row.
 */
export const parseCsvObjects = (text: string, options: CsvObjectParseOptions = {}): CsvObject[] => {
  const {
    header = true,
    headers: explicitHeaders,
    extraColumns = 'error',
    missingValue = null,
    ...csv
  } = options;
  const rows = parseCsv(text, csv);
  const headers =
    explicitHeaders === undefined
      ? header
        ? (rows.shift() ?? [])
        : Array.from(
            { length: rows.reduce((width, row) => Math.max(width, row.length), 0) },
            (_value, index) => String(index + 1),
          )
      : [...explicitHeaders];

  return rows
    .filter((row) => row.length > 0)
    .map((row, rowIndex) => {
      if (extraColumns === 'error' && row.length > headers.length) {
        throw new CsvRangeError(
          'ERR_CSV_INVALID_VALUE',
          `row ${rowIndex + 1} contains ${row.length} cells for ${headers.length} headers`,
          { line: rowIndex + (explicitHeaders === undefined && header ? 2 : 1) },
        );
      }
      return Object.fromEntries(
        headers.map((header, index) => [header, row[index] ?? missingValue]),
      );
    });
};

/**
 * Serialize plain objects as header-first CSV.
 *
 * @param {readonly Readonly<CsvObject>[]} objects - Records serialized without mutation.
 * @param {CsvObjectStringifyOptions} options - Header selection and CSV dialect controls.
 * @returns {string} Complete CSV text with deterministic discovered-header order.
 */
export const stringifyCsvObjects = (
  objects: readonly Readonly<CsvObject>[],
  options: CsvObjectStringifyOptions = {},
): string => {
  const { header = true, headers: explicitHeaders, ...csv } = options;
  const headers =
    explicitHeaders === undefined
      ? [...new Set(objects.flatMap((object) => Object.keys(object)))]
      : [...explicitHeaders];
  const dataRows = objects.map((object) => headers.map((name) => object[name] ?? ''));
  const rows: CsvRow[] = header ? [headers, ...dataRows] : dataRows;
  return stringifyCsv(rows, csv);
};
