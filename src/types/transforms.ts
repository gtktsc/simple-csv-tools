import type { CsvRow } from '@csv-types/public-csv';

/** Header-separated CSV data used by transform services. */
export type CsvTableData = {
  /** Column names in source order. */
  headers: CsvRow;
  /** Data rows without the header row. */
  rows: CsvRow[];
};

/** Column reference accepted by transform services. */
export type CsvColumn = string | number;

/** Join behavior for unmatched rows. */
export type CsvJoinKind = 'inner' | 'left' | 'right' | 'full';

/** Options for joining two CSV tables. */
export type JoinCsvOptions = {
  /** Column in the left table. */
  leftKey: CsvColumn;
  /** Column in the right table. */
  rightKey?: CsvColumn;
  /** Which unmatched rows to retain. */
  kind?: CsvJoinKind;
};

/** Options for stacking CSV tables. */
export type StackCsvOptions = {
  /** Require identical headers or align their union. */
  mode?: 'strict' | 'union';
};

/** Options for sorting a CSV table. */
export type SortCsvOptions = {
  /** Column whose values determine order. */
  column: CsvColumn;
  /** Sort direction. */
  direction?: 'ascending' | 'descending';
  /** Compare values numerically when both are finite numbers. */
  numeric?: boolean;
};

/** Options for normalizing rows. */
export type CleanCsvOptions = {
  /** Target row width; defaults to the widest row. */
  width?: number;
  /** Value appended to short rows. */
  fill?: string;
  /** Trim leading and trailing whitespace from cells. */
  trim?: boolean;
};

/** Inferred scalar kind for one CSV cell. */
export type CsvValueKind = 'empty' | 'boolean' | 'integer' | 'number' | 'date' | 'text';

/** Basic statistics for one CSV column. */
export type CsvColumnSummary = {
  /** Column name. */
  column: string;
  /** Number of available cells. */
  count: number;
  /** Number of empty cells. */
  empty: number;
  /** Number of distinct cell values. */
  distinct: number;
  /** Dominant inferred non-empty value kind. */
  kind: CsvValueKind;
  /** Arithmetic mean when every non-empty value is numeric. */
  mean?: number;
};
