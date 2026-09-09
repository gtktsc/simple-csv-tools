import type { CsvErrorCode, CsvErrorOptions } from '@csv-types/errors';

type CsvErrorMetadata = {
  readonly code: CsvErrorCode;
  readonly path: string | undefined;
  readonly line: number | undefined;
  readonly column: number | undefined;
};

const metadata = (code: CsvErrorCode, options: CsvErrorOptions): CsvErrorMetadata => ({
  code,
  path: options.path,
  line: options.line,
  column: options.column,
});

/** Type or shape error with stable CSV metadata. */
export class CsvTypeError extends TypeError implements CsvErrorMetadata {
  declare public readonly code: CsvErrorCode;
  declare public readonly path: string | undefined;
  declare public readonly line: number | undefined;
  declare public readonly column: number | undefined;

  /**
   * Create a public CSV type error.
   *
   * @param {CsvErrorCode} code - Stable machine-readable error code.
   * @param {string} message - Human-readable diagnostic.
   * @param {CsvErrorOptions} options - Source coordinates, path, cause, and stack controls.
   */
  public constructor(code: CsvErrorCode, message: string, options: CsvErrorOptions = {}) {
    super(message, options);
    this.name = 'CsvTypeError';
    Object.assign(this, metadata(code, options));
  }
}

/** Range or value error with stable CSV metadata. */
export class CsvRangeError extends RangeError implements CsvErrorMetadata {
  declare public readonly code: CsvErrorCode;
  declare public readonly path: string | undefined;
  declare public readonly line: number | undefined;
  declare public readonly column: number | undefined;

  /**
   * Create a public CSV range error.
   *
   * @param {CsvErrorCode} code - Stable machine-readable error code.
   * @param {string} message - Human-readable diagnostic.
   * @param {CsvErrorOptions} options - Source coordinates, path, cause, and stack controls.
   */
  public constructor(code: CsvErrorCode, message: string, options: CsvErrorOptions = {}) {
    super(message, options);
    this.name = 'CsvRangeError';
    Object.assign(this, metadata(code, options));
  }
}

/** File or stream error with stable CSV metadata. */
export class CsvIoError extends Error implements CsvErrorMetadata {
  declare public readonly code: CsvErrorCode;
  declare public readonly path: string | undefined;
  declare public readonly line: number | undefined;
  declare public readonly column: number | undefined;

  /**
   * Create a public CSV I/O error.
   *
   * @param {CsvErrorCode} code - Stable machine-readable error code.
   * @param {string} message - Human-readable diagnostic.
   * @param {CsvErrorOptions} options - Source coordinates, path, cause, and stack controls.
   */
  public constructor(code: CsvErrorCode, message: string, options: CsvErrorOptions = {}) {
    super(message, options);
    this.name = 'CsvIoError';
    Object.assign(this, metadata(code, options));
  }
}

/** Database error with stable CSV metadata. */
export class CsvSqlError extends Error implements CsvErrorMetadata {
  declare public readonly code: CsvErrorCode;
  declare public readonly path: string | undefined;
  declare public readonly line: number | undefined;
  declare public readonly column: number | undefined;

  /**
   * Create a public CSV SQL error.
   *
   * @param {CsvErrorCode} code - Stable machine-readable error code.
   * @param {string} message - Human-readable diagnostic.
   * @param {CsvErrorOptions} options - Source coordinates, path, cause, and stack controls.
   */
  public constructor(code: CsvErrorCode, message: string, options: CsvErrorOptions = {}) {
    super(message, options);
    this.name = 'CsvSqlError';
    Object.assign(this, metadata(code, options));
  }
}
