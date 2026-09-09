import type { PositionalArgs } from '@csv-types/cli';

/** Parsed arguments for the SQL-to-CSV command. */
export type Sql2csvArgs = {
  /** SQL query text. */
  query?: string;
  /** Database connection string or SQLite path. */
  db?: string;
  /** Query-file input encoding. */
  encoding?: string;
  /** Whether output omits headers. */
  noHeaderRow?: boolean;
  /** Whether output includes line numbers. */
  linenumbers?: boolean;
  /** Backend engine options. */
  engineOption?: unknown[];
  /** Backend execution options. */
  executionOption?: unknown[];
} & PositionalArgs;

/** Marker retaining SQL null separately from the literal string NULL. */
export type SqlNullCell = {
  /** SQL-null marker. */
  __sqlNullCell: true;
};

/** Cell value used by SQL-to-CSV query evaluation. */
export type SqlCell = string | SqlNullCell;
