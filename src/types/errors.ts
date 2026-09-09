/** Stable machine-readable CSV failure categories. */
export type CsvErrorCode =
  | 'ERR_CSV_INVALID_TYPE'
  | 'ERR_CSV_INVALID_VALUE'
  | 'ERR_CSV_PARSE'
  | 'ERR_CSV_IO'
  | 'ERR_CSV_SQL';

/** Optional location and cause metadata shared by public CSV errors. */
export type CsvErrorOptions = ErrorOptions & {
  /** Public option or input path associated with the failure. */
  readonly path?: string;
  /** One-based input line associated with the failure. */
  readonly line?: number;
  /** One-based input column associated with the failure. */
  readonly column?: number;
};
