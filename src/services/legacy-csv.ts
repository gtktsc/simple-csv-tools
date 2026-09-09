import { CSV_EXTRA_FIELDS } from '@constants/csv';
import type {
  CsvDialectOptions,
  CsvDictionaryRow,
  CsvDictReaderOptions,
  CsvDictWriterOptions,
  CsvReaderOptions,
  CsvWriteOptions,
  CsvWriterOptions,
} from '@csv-types/csv';
import { stringRepr } from '@helpers/value-repr';
import { CsvParseError, CsvWriteError, parseCsv, stringifyCsv } from '@services/parsing/csv';
import { withCsvReaderLineNumbers } from '@services/parsing/csv-line-numbers';
import {
  normalizeCsvStreamRecord,
  parseCsvRecordInfoStream,
  parseCsvRecordStream,
} from '@services/parsing/csv-stream';

export { CsvParseError, CsvWriteError, CSV_EXTRA_FIELDS };
export type {
  CsvDialectOptions,
  CsvDictionaryRow,
  CsvDictReaderOptions,
  CsvDictWriterOptions,
  CsvReaderOptions,
  CsvWriteOptions,
  CsvWriterOptions,
} from '@csv-types/csv';

/**
 * Parse CSV text into rows with optional header and line-number handling.
 * @param {string} text - Complete CSV input.
 * @param {CsvReaderOptions} options - Dialect and reader behavior.
 * @returns {string[][]} Parsed rows.
 */
export const readCsv = (text: string, options: CsvReaderOptions = {}): string[][] => {
  const { header, lineNumbers = false, noHeaderRow, ...dialect } = options;
  const table = parseCsv(text, { ...dialect, noHeaderRow: true });
  if (!lineNumbers) {
    return table.rows;
  }

  const hasHeader = header ?? !noHeaderRow;
  if (!hasHeader) {
    return withCsvReaderLineNumbers(table, text, { ...dialect, noHeaderRow: true }).rows;
  }
  if (table.rows.length === 0) {
    return [];
  }

  const [headers = [], ...rows] = table.rows;
  const numbered = withCsvReaderLineNumbers({ headers, rows, defaultHeaders: false }, text, {
    ...dialect,
    noHeaderRow: false,
  });
  return [numbered.headers, ...numbered.rows];
};

/**
 * Serialize row arrays as CSV text.
 * @param {ReadonlyArray<ReadonlyArray<unknown>>} rows - Values to serialize.
 * @param {CsvWriterOptions} options - Dialect and writer behavior.
 * @returns {string} Serialized CSV text.
 */
export const writeCsv = (
  rows: readonly (readonly unknown[])[],
  options: CsvWriterOptions = {},
): string => {
  const { lineNumbers = false, ...writeOptions } = options;
  const outputRows = lineNumbers
    ? rows.map((row, index) => [index === 0 ? 'line_number' : index, ...row])
    : rows;
  return stringifyCsv(outputRows, writeOptions);
};

/** Parse CSV text into dictionaries keyed by field names. */
export class CsvDictReader implements Iterable<CsvDictionaryRow> {
  public readonly fieldNames: string[];
  readonly #rows: string[][];
  readonly #restKey: string | symbol | null;
  readonly #restValue: string | null;

  /**
   * Create a reusable dictionary-row iterable.
   * @param {string} text - Complete CSV input.
   * @param {CsvDictReaderOptions} options - Field-name, surplus-field, and dialect behavior.
   */
  public constructor(text: string, options: CsvDictReaderOptions = {}) {
    const { fieldNames, restKey = CSV_EXTRA_FIELDS, restValue = null, ...dialect } = options;
    const rows = readCsv(text, dialect);
    this.fieldNames = fieldNames ? [...fieldNames] : [...(rows.shift() ?? [])];
    this.#rows = rows;
    this.#restKey = restKey;
    this.#restValue = restValue;
  }

  /**
   * Iterate parsed rows as field-name dictionaries.
   * @returns {Iterator<CsvDictionaryRow>} Iterator over parsed dictionary rows.
   */
  public *[Symbol.iterator](): Iterator<CsvDictionaryRow> {
    for (const row of this.#rows) {
      if (row.length === 0) {
        continue;
      }
      const record: CsvDictionaryRow = Object.fromEntries(
        this.fieldNames.map((fieldName, index) => [fieldName, row[index] ?? this.#restValue]),
      );
      if (this.#restKey !== null && row.length > this.fieldNames.length) {
        Object.defineProperty(record, this.#restKey, {
          configurable: true,
          enumerable: true,
          value: row.slice(this.fieldNames.length),
          writable: true,
        });
      }
      yield record;
    }
  }
}

/** Error raised when a dictionary row violates writer field constraints. */
export class CsvDictionaryError extends Error {
  /**
   * Create a dictionary writer error.
   * @param {string} message - Human-readable validation failure.
   */
  public constructor(message: string) {
    super(message);
    this.name = 'CsvDictionaryError';
  }
}

/** Serialize dictionaries in a fixed field order. */
export class CsvDictWriter {
  public readonly fieldNames: string[];
  readonly #extrasAction: 'raise' | 'ignore';
  readonly #lineNumbers: boolean;
  readonly #restValue: unknown;
  readonly #writeOptions: CsvWriteOptions;
  #rowCount = 0;

  /**
   * Create a stateful dictionary writer.
   * @param {readonly string[]} fieldNames - Output columns in serialization order.
   * @param {CsvDictWriterOptions} options - Unknown-field, line-number, and dialect behavior.
   */
  public constructor(fieldNames: readonly string[], options: CsvDictWriterOptions = {}) {
    const {
      extrasAction = 'raise',
      lineNumbers = false,
      restValue = '',
      ...writeOptions
    } = options;
    this.fieldNames = lineNumbers ? ['line_number', ...fieldNames] : [...fieldNames];
    this.#extrasAction = extrasAction;
    this.#lineNumbers = lineNumbers;
    this.#restValue = restValue;
    this.#writeOptions = writeOptions;
  }

  /**
   * Serialize configured field names as a header row.
   * @returns {string} Serialized header record.
   */
  public writeHeader(): string {
    return this.writeRow(
      Object.fromEntries(this.fieldNames.map((fieldName) => [fieldName, fieldName])),
    );
  }

  /**
   * Serialize one dictionary row.
   * @param {Readonly<Record<string, unknown>>} row - Values keyed by output field name.
   * @returns {string} Serialized CSV record.
   */
  public writeRow(row: Readonly<Record<string, unknown>>): string {
    return writeCsv([this.#recordValues(row)], this.#writeOptions);
  }

  /**
   * Serialize multiple dictionary rows.
   * @param {Iterable<Readonly<Record<string, unknown>>>} rows - Dictionaries to serialize.
   * @returns {string} Serialized CSV records.
   */
  public writeRows(rows: Iterable<Readonly<Record<string, unknown>>>): string {
    return writeCsv(
      [...rows].map((row) => this.#recordValues(row)),
      this.#writeOptions,
    );
  }

  #recordValues(row: Readonly<Record<string, unknown>>): unknown[] {
    if (this.#extrasAction === 'raise') {
      const fields = new Set(this.fieldNames);
      const extras = Object.keys(row).filter((key) => !fields.has(key));
      const symbolExtras = Object.getOwnPropertySymbols(row).filter(
        (key) => Object.getOwnPropertyDescriptor(row, key)?.enumerable,
      );
      if (extras.length > 0 || symbolExtras.length > 0) {
        const renderedExtras = [
          ...extras.map(stringRepr),
          ...symbolExtras.map((key) =>
            key === CSV_EXTRA_FIELDS ? 'None' : stringRepr(String(key)),
          ),
        ];
        throw new CsvDictionaryError(
          `dict contains fields not in fieldnames: ${renderedExtras.join(', ')}`,
        );
      }
    }
    const values = this.fieldNames.map((fieldName) =>
      Object.hasOwn(row, fieldName) ? row[fieldName] : this.#restValue,
    );
    if (this.#lineNumbers) {
      values[0] = this.#rowCount === 0 ? 'line_number' : this.#rowCount;
      this.#rowCount += 1;
    }
    return values;
  }
}

/**
 * Parse encoded CSV chunks without buffering the full input.
 * @param {AsyncIterable<Uint8Array>} input - Encoded CSV byte chunks.
 * @param {CsvReaderOptions} options - Dialect and reader behavior.
 * @returns {AsyncIterable<string[]>} Parsed rows.
 */
export const readCsvStream = (
  input: AsyncIterable<Uint8Array>,
  options: CsvReaderOptions = {},
): AsyncIterable<string[]> => {
  const { header, lineNumbers = false, noHeaderRow, ...dialect } = options;
  if (!lineNumbers) {
    return readNormalizedCsvStream(input, dialect);
  }
  return readNumberedCsvStream(input, dialect, header ?? !noHeaderRow);
};

/**
 * Serialize rows into encoded CSV chunks.
 * @param {AsyncIterable<readonly unknown[]>} rows - Rows produced asynchronously.
 * @param {CsvWriterOptions} options - Dialect and writer behavior.
 * @returns {AsyncIterable<Uint8Array>} Encoded CSV chunks.
 */
export async function* writeCsvStream(
  rows: AsyncIterable<readonly unknown[]>,
  options: CsvWriterOptions = {},
): AsyncIterable<Uint8Array> {
  const { lineNumbers = false, ...writeOptions } = options;
  const rowOptions: CsvWriteOptions = { ...writeOptions, addBom: false };
  writeCsv([], rowOptions);
  if (writeOptions.addBom) {
    yield Buffer.from('\uFEFF');
  }
  let rowCount = 0;
  for await (const row of rows) {
    const outputRow = lineNumbers ? [rowCount === 0 ? 'line_number' : rowCount, ...row] : row;
    rowCount += 1;
    yield Buffer.from(writeCsv([outputRow], rowOptions));
  }
}

async function* readNormalizedCsvStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
): AsyncIterable<string[]> {
  for await (const record of parseCsvRecordStream(input, options)) {
    yield record;
  }
}

async function* readNumberedCsvStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
  header: boolean,
): AsyncIterable<string[]> {
  let lineOffset: number | undefined;
  let first = true;
  for await (const { line, record } of parseCsvRecordInfoStream(input, options)) {
    let relativeLine = line;
    if (options.escapechar === undefined && options.stdinTextMode !== true) {
      lineOffset ??= line - csvRecordLineSpan(record);
      relativeLine -= lineOffset;
    }
    const lineNumber = header
      ? first && relativeLine === 1
        ? 'line_numbers'
        : String(relativeLine - 1)
      : String(relativeLine);
    yield [lineNumber, ...normalizeCsvStreamRecord(record, options.stdinTextMode)];
    first = false;
  }
}

const csvRecordLineSpan = (record: readonly string[]): number => {
  let lineBreaks = 0;
  for (const field of record) {
    lineBreaks += field.split(/\r\n|\r|\n/).length - 1;
  }
  return lineBreaks + 1;
};
