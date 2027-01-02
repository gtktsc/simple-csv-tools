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
  /** Compare numbers by value; other text and empty cells go after them. */
  numeric?: boolean;
};

/** Options for removing repeated rows. */
export type DedupeCsvOptions = {
  /** Columns that identify a row; the whole row by default. */
  columns?: readonly CsvColumn[];
  /** Which of the repeated rows stays. Defaults to the first one. */
  keep?: 'first' | 'last';
};

/** Options for comparing two CSV tables. */
export type DiffCsvOptions = {
  /** Columns that identify a row in both tables; the whole row by default. */
  key?: CsvColumn | readonly CsvColumn[];
};

/** One cell that differs between two tables. */
export type CsvCellChange = {
  /** Key values of the row, in key-column order. */
  key: CsvRow;
  /** Name of the changed column. */
  column: string;
  /** Value in the first table. */
  before: string;
  /** Value in the second table. */
  after: string;
};

/** Differences between two CSV tables. */
export type CsvDiff = {
  /** Names of the key columns. */
  keyColumns: CsvRow;
  /** Columns present only in the second table. */
  addedColumns: CsvRow;
  /** Columns present only in the first table. */
  removedColumns: CsvRow;
  /** Rows present only in the second table, with its columns. */
  added: CsvTableData;
  /** Rows present only in the first table, with its columns. */
  removed: CsvTableData;
  /** Changed cells of rows present in both tables. */
  changed: CsvCellChange[];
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
