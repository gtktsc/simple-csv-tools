/** Database cell returned by SQL adapters. */
export type SqlCell = string | number | bigint | boolean | Date | Uint8Array | null;

/** Buffered SQL query result. */
export type SqlQueryResult = {
  /** Result column names in source order. */
  headers: string[];
  /** Result rows in source order. */
  rows: SqlCell[][];
};

/** Event emitted by a streaming SQL query. */
export type SqlQueryEvent =
  | { /** Event discriminator. */ kind: 'headers'; /** Result column names. */ headers: string[] }
  | { /** Event discriminator. */ kind: 'row'; /** Result row. */ row: SqlCell[] };

/** Supported external SQL driver families. */
export type SqlBackend = 'postgresql' | 'mysql' | 'mssql' | 'oracle';

/** Options shared by external SQL operations. */
export type SqlQueryOptions = {
  /** Maximum rows requested from a streaming backend in one batch. */
  batchSize?: number;
  /** Enable Oracle thick mode with optional driver initialization settings. */
  oracleThickMode?: true | Record<string, string | number | boolean>;
};
