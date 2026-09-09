/** Dialect and limit controls consumed by the incremental field scanner. */
export type CsvFieldSizeOptions = {
  /** Field delimiter matched outside quotes. */
  delimiter: string;
  /** Opening and closing quote sequence. */
  quotechar?: string;
  /** Character escaping the next source character. */
  escapechar?: string;
  /** Numeric quoting mode; 3 disables quote handling. */
  quoting?: number;
  /** Treat doubled quote characters as separate closing and opening quotes. */
  noDoublequote?: boolean;
  /** Ignore leading ASCII spaces before an unquoted field. */
  skipInitialSpace?: boolean;
  /** Normalize bare carriage returns while scanning standard input. */
  stdinTextMode?: boolean;
  /** Maximum decoded Unicode code-point count per field. */
  maxfieldsize?: number;
};

/** Output emitted by one incremental field-size scan operation. */
export type CsvFieldSizeScanResult = {
  /** Fully consumed source prefix safe to forward downstream. */
  output: string;
  /** First validation failure, retained by subsequent scanner calls. */
  error?: Error;
};

/** Optional policy hooks layered on the core field scanner. */
export type CsvFieldSizeScannerBehavior = {
  /** Reject bare carriage returns outside quoted values. */
  rejectBareCarriageReturn?: boolean;
  /** Validate each completed decoded field before output advances. */
  validateField?: (value: string, quoted: boolean) => void;
};

/** One complete raw CSV record and its physical line consumption. */
export type CsvRecordBoundary = {
  /** Exact record source including any terminating newline. */
  raw: string;
  /** Number of physical source lines occupied by the record. */
  lineSpan: number;
};
