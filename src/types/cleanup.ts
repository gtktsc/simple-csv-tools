/** Options controlling row cleanup checks and repairs. */
export type RowCheckerOptions = {
  /** Report rows whose field count differs from the header width. */
  lengthMismatch?: boolean;
  /** Report columns that contain no non-empty values. */
  emptyColumns?: boolean;
  /** Collapse repeated whitespace in header names before validation. */
  headerNormalizeSpace?: boolean;
  /** Join short rows into the following row when possible. */
  joinShortRows?: boolean;
  /** Text inserted between cells when joining short rows. */
  separator?: string;
  /** Pad short rows to the header width. */
  fillShortRows?: boolean;
  /** Cell value used when padding short rows. */
  fillValue?: string | null;
  /** Report row and column positions from zero instead of one. */
  zeroBased?: boolean;
  /** Exclude invalid rows from the cleaned output. */
  omitErrorRows?: boolean;
  /** Data-row line numbers. Defaults to one-based positions after the header. */
  lineNumbers?: Iterable<number>;
};
