import { makeDefaultHeaders } from '@helpers/default-headers';
import {
  type CsvDialectOptions,
  type CsvTable,
  prepareCsvRead,
  resolveDelimiter,
} from '@services/parsing/csv';
import { scanCsvRecordBoundaries } from '@services/parsing/csv-record-boundaries';

/**
 * Maps parsed data rows to their ending physical source lines.
 *
 * The header record is excluded and multiline quoted records count every
 * physical line they consume.
 *
 * @param {string} input - Original CSV source text.
 * @param {CsvDialectOptions} options - Preparation and dialect rules.
 * @param {number} rowCount - Maximum number of data-row positions to return.
 * @returns {number[]} One-based ending line for each available data row.
 */
export const csvDataLineNumbers = (
  input: string,
  options: CsvDialectOptions,
  rowCount: number,
): number[] => {
  const spans = csvRecordLineSpans(input, options);
  const lineNumbers: number[] = [];
  let lineNumber = Math.max((spans[0] ?? 1) - 1, 0);

  for (const span of spans.slice(1, rowCount + 1)) {
    lineNumber += span;
    lineNumbers.push(lineNumber);
  }

  return lineNumbers;
};

/**
 * Adds a leading column with each record's final physical line number.
 *
 * Prepared input uses zero-based counts with headers and one-based counts without.
 * The new header is `line_numbers` for single-line headers, the ending line number
 * for multiline headers, or a generated column name for headerless input.
 *
 * @param {CsvTable} table - Parsed table to augment without mutation.
 * @param {string} input - Original CSV source text.
 * @param {CsvDialectOptions} options - Preparation and dialect rules.
 * @returns {CsvTable} Newly allocated table with a leading line-number column.
 */
export const withCsvReaderLineNumbers = (
  table: CsvTable,
  input: string,
  options: CsvDialectOptions,
): CsvTable => {
  const spans = csvRecordLineSpans(input, options);

  if (options.noHeaderRow) {
    let lineNumber = 0;
    const rows = table.rows.map((row, index) => {
      lineNumber += spans[index] ?? 1;
      return [String(lineNumber), ...row];
    });
    return {
      headers: makeDefaultHeaders((table.headers.length || table.rows[0]?.length || 0) + 1),
      rows,
      defaultHeaders: true,
    };
  }

  const headerEndLine = spans[0] ?? 1;
  let lineNumber = headerEndLine - 1;
  return {
    headers: [headerEndLine === 1 ? 'line_numbers' : String(lineNumber), ...table.headers],
    rows: table.rows.map((row, index) => {
      lineNumber += spans[index + 1] ?? 1;
      return [String(lineNumber), ...row];
    }),
    defaultHeaders: false,
  };
};

const csvRecordLineSpans = (input: string, options: CsvDialectOptions): number[] => {
  const prepared = prepareCsvRead(input, options);
  const dialect = prepared.options;
  const delimiter = resolveDelimiter(dialect, prepared.source);
  return scanCsvRecordBoundaries(prepared.source, dialect, delimiter).map(
    ({ lineSpan }) => lineSpan,
  );
};
