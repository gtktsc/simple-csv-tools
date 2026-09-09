import type { CsvErrorOptions } from '@csv-types/errors';

/**
 * Reports a CSV parse failure together with safely copied partial records.
 */
export class CsvParseError extends Error {
  readonly code = 'ERR_CSV_PARSE' as const;
  readonly path: string | undefined;
  readonly line: number | undefined;
  readonly column: number | undefined;
  readonly records: string[][];

  /**
   * Creates a parse failure without retaining mutable caller-owned rows.
   *
   * @param {string} message - Human-readable parse failure.
   * @param {readonly string[][]} records - Records completed before the failure.
   * @param {CsvErrorOptions} options - Optional path, position, and error cause.
   */
  constructor(message: string, records: readonly string[][], options: CsvErrorOptions = {}) {
    super(message, options);
    this.name = 'CsvParseError';
    this.path = options.path;
    this.line = options.line;
    this.column = options.column;
    this.records = records.map((record) => [...record]);
  }
}

/**
 * Extends a parse failure with the exact source-string offset.
 */
export class PositionedCsvParseError extends CsvParseError {
  readonly sourceIndex: number;

  /**
   * Creates a positional parse failure for later line and column mapping.
   *
   * @param {string} message - Human-readable parse failure.
   * @param {readonly string[][]} records - Records completed before the failure.
   * @param {number} sourceIndex - Zero-based offset in normalized source text.
   * @param {CsvErrorOptions} options - Optional path, position, and error cause.
   */
  constructor(
    message: string,
    records: readonly string[][],
    sourceIndex: number,
    options?: CsvErrorOptions,
  ) {
    super(message, records, options);
    this.sourceIndex = sourceIndex;
  }
}

/**
 * Reports serialization failure while preserving successfully written output.
 */
export class CsvWriteError extends Error {
  readonly output: string;

  /**
   * Creates a write failure with the complete recoverable output prefix.
   *
   * @param {string} message - Human-readable serialization failure.
   * @param {string} output - CSV text completed before the failure.
   * @param {ErrorOptions} options - Optional underlying error cause.
   */
  constructor(message: string, output: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CsvWriteError';
    this.output = output;
  }
}
