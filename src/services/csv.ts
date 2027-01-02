import type {
  CsvChunks,
  CsvParseOptions,
  CsvRow,
  CsvStringifyOptions,
} from '@csv-types/public-csv';
import { writableCell } from '@services/csv-cells';
import { csvByteChunks } from '@services/csv-chunks';
import { parserDialect, shapeRow, writerDialect } from '@services/csv-options';
import { readCsv, readCsvStream, writeCsv, writeCsvStream } from '@services/legacy-csv';

/**
 * Parse CSV text into rows, including any header row.
 *
 * @param {string} text - Complete decoded CSV source.
 * @param {CsvParseOptions} options - Dialect, limits, and newline controls.
 * @returns {CsvRow[]} Parsed rows in source order.
 * @throws {CsvParseError} When the input breaks the dialect, a limit, or a `strict` rule.
 */
export const parseCsv = (text: string, options: CsvParseOptions = {}): CsvRow[] => {
  const rows = readCsv(text, parserDialect(options));
  if (!options.trim && !options.skipEmptyRows) return rows;
  return rows.flatMap((row) => {
    const shaped = shapeRow(row, options);
    return shaped === undefined ? [] : [shaped];
  });
};

/**
 * Serialize CSV rows into text.
 *
 * Numbers, booleans, and bigints are written as is, dates as ISO 8601 text,
 * objects as JSON, and missing values as empty cells.
 *
 * @param {readonly (readonly unknown[])[]} rows - Rows to serialize without mutation.
 * @param {CsvStringifyOptions} options - Dialect, quoting, BOM, and record-delimiter controls.
 * @returns {string} Complete encoded CSV text.
 */
export const stringifyCsv = (
  rows: readonly (readonly unknown[])[],
  options: CsvStringifyOptions = {},
): string => {
  return writeCsv(
    rows.map((row) => writableRow(row, options)),
    writerDialect(options),
  );
};

/**
 * Parse CSV chunks without buffering the complete input.
 *
 * @param {CsvChunks} input - Ordered UTF-8 byte chunks or text chunks.
 * @param {CsvParseOptions} options - Dialect, limits, and newline controls.
 * @returns {AsyncIterable<CsvRow>} Rows emitted as records complete.
 * @throws {CsvParseError} While iterating, when the input breaks the dialect or a limit.
 */
export async function* parseCsvStream(
  input: CsvChunks,
  options: CsvParseOptions = {},
): AsyncIterable<CsvRow> {
  for await (const row of readCsvStream(csvByteChunks(input), parserDialect(options))) {
    const shaped = shapeRow(row, options);
    if (shaped !== undefined) yield shaped;
  }
}

/**
 * Serialize rows into encoded CSV chunks without buffering the complete output.
 *
 * @param {AsyncIterable<readonly unknown[]> | Iterable<readonly unknown[]>} rows - Row source.
 * @param {CsvStringifyOptions} options - Dialect, quoting, BOM, and delimiter controls.
 * @returns {AsyncIterable<Uint8Array>} UTF-8 chunks in row order.
 */
export const stringifyCsvStream = (
  rows: AsyncIterable<readonly unknown[]> | Iterable<readonly unknown[]>,
  options: CsvStringifyOptions = {},
): AsyncIterable<Uint8Array> => {
  return writeCsvStream(writableRows(rows, options), writerDialect(options));
};

async function* writableRows(
  rows: AsyncIterable<readonly unknown[]> | Iterable<readonly unknown[]>,
  options: CsvStringifyOptions,
): AsyncIterable<unknown[]> {
  for await (const row of rows) yield writableRow(row, options);
}

const writableRow = (row: readonly unknown[], options: CsvStringifyOptions): unknown[] =>
  row.map((value) => writableCell(value, options.escapeFormulas));
