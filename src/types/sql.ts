/** Value accepted in parsed SQL option objects. */
export type SqlOptionValue =
  | string
  | number
  | bigint
  | boolean
  | null
  | SqlOptionValue[]
  | { [key: string]: SqlOptionValue };

/** SQL backends supported by command option parsing. */
export type SupportedSqlBackend = 'sqlite' | 'postgresql' | 'mysql' | 'mssql' | 'oracle';

/** Resolved SQL engine setup options. */
export type ResolvedSqlEngineOptions = {
  /** Enable Oracle thick mode with optional driver initialization settings. */
  thickMode?: true | Record<string, SqlOptionValue>;
};

/** Resolved SQL query execution options. */
export type ResolvedSqlExecutionOptions = {
  /** Maximum rows requested from a backend in one batch. */
  batchSize: number;
  /** Disable positional parameter binding. */
  noParameters: boolean;
  /** Stream rows instead of buffering the complete result. */
  streamResults: boolean;
};
