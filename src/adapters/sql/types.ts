import type { ResolvedSqlEngineOptions, ResolvedSqlExecutionOptions } from '@adapters/sql/options';

/** Scalar value returned by a supported external SQL driver. */
export type ExternalSqlCell = string | number | boolean | bigint | Date | Buffer | null;

/** Materialized external query output with stable header order. */
export type ExternalSqlQueryResult = {
  /** Driver-reported column labels in result order. */
  headers: string[];
  /** Result rows aligned with the reported headers. */
  rows: ExternalSqlCell[][];
};

/** Stream event announcing external query column labels. */
export type ExternalSqlQueryHeaders = {
  /** Discriminator for the one-time header event. */
  kind: 'headers';
  /** Driver-reported column labels in result order. */
  headers: string[];
};

/** Stream event carrying one external query result row. */
export type ExternalSqlQueryRow = {
  /** Discriminator for a row event. */
  kind: 'row';
  /** Driver values aligned with the preceding header event. */
  row: ExternalSqlCell[];
};

/** Ordered header-or-row event emitted by streaming external queries. */
export type ExternalSqlQueryEvent = ExternalSqlQueryHeaders | ExternalSqlQueryRow;

/** External SQL engine supported by dynamic backend dispatch. */
export type ExternalSqlBackend = 'postgresql' | 'mysql' | 'mssql' | 'oracle';

/** TLS switches passed to the Microsoft SQL Server driver. */
export type MssqlTlsOptions = {
  /** Whether the connection negotiates encrypted transport. */
  encrypt: boolean;
  /** Whether TLS accepts a server certificate outside the trusted chain. */
  trustServerCertificate: boolean;
};

/** Minimal PostgreSQL client surface consumed by the adapter. */
export type PgClientCompat = {
  /** Opens the configured database session. */
  connect(): Promise<void>;
  /** Closes the session and underlying resources. */
  end(): Promise<void>;
  /** Executes SQL in object-row or array-row mode. */
  query(
    config:
      | string
      | {
          /** SQL text submitted to PostgreSQL. */
          text: string;
          /** Positional row mode required by the adapter. */
          rowMode?: 'array';
        },
  ): Promise<{
    /** Result-field metadata in driver order. */
    fields: Array<{
      /** PostgreSQL result-column label. */
      name: string;
    }>;
    /** Materialized result rows in the selected row mode. */
    rows: unknown[];
  }>;
};

/** Dynamically imported PostgreSQL module surface consumed by the adapter. */
export type PgModuleCompat = {
  /** PostgreSQL client constructor. */
  Client: new (options: {
    /** PostgreSQL connection URI. */
    connectionString: string;
  }) => PgClientCompat;
  /** Optional global parser registry for exact text decoding. */
  types?: {
    /** Replaces the value parser for one PostgreSQL type OID. */
    setTypeParser(oid: number, parser: (value: string) => unknown): void;
  };
};

/** Minimal mysql2 promise-connection surface consumed by the adapter. */
export type MysqlConnectionCompat = {
  /** Begins a transaction for a multi-statement workflow. */
  beginTransaction(): Promise<void>;
  /** Commits the active transaction. */
  commit(): Promise<void>;
  /** Rolls back the active transaction. */
  rollback(): Promise<void>;
  /** Closes the connection and underlying socket. */
  end(): Promise<void>;
  /** Executes SQL and returns rows plus field metadata. */
  query(
    config:
      | string
      | {
          /** SQL text submitted to MySQL. */
          sql: string;
          /** Whether result rows are positional arrays. */
          rowsAsArray?: boolean;
          /** Whether temporal database values remain text. */
          dateStrings?: boolean;
        },
  ): Promise<
    [
      unknown,
      Array<{
        /** MySQL result-column label. */
        name: string;
      }>,
    ]
  >;
  /** Callback-layer connection used to expose mysql2 query streams. */
  connection: {
    /** Creates a row-array query stream. */
    query(config: {
      /** SQL text submitted to MySQL. */
      sql: string;
      /** Whether result rows are positional arrays. */
      rowsAsArray: boolean;
      /** Whether temporal database values remain text. */
      dateStrings: boolean;
    }): MysqlQueryCompat;
  };
};

type MysqlQueryCompat = {
  stream(options?: { highWaterMark?: number }): MysqlQueryStreamCompat;
};

/** Async row stream returned by the mysql2 callback API. */
export type MysqlQueryStreamCompat = {
  /** Registers the field-metadata listener emitted before rows. */
  once(
    event: 'fields',
    listener: (
      fields: Array<{
        /** MySQL result-column label. */
        name: string;
      }>,
    ) => void,
  ): MysqlQueryStreamCompat;
  /** Registers the normal-completion listener. */
  once(event: 'end', listener: () => void): MysqlQueryStreamCompat;
  /** Registers the terminal driver-error listener. */
  once(event: 'error', listener: (error: Error) => void): MysqlQueryStreamCompat;
} & AsyncIterable<ExternalSqlCell[]>;

/** Dynamically imported mysql2 promise-module surface consumed by the adapter. */
export type MysqlModuleCompat = {
  /** Opens one connection with exact date strings and array rows available. */
  createConnection(options: {
    /** Driver connection URI. */
    uri: string;
    /** Whether temporal database values remain text. */
    dateStrings?: boolean;
    /** Whether rows are returned as positional arrays. */
    rowsAsArray?: boolean;
  }): Promise<MysqlConnectionCompat>;
};

/** Minimal Microsoft SQL Server connection-pool surface consumed by the adapter. */
export type MssqlPoolCompat = {
  /** Closes the pool and all database connections. */
  close(): Promise<void>;
  /** Opens the pool and resolves to the connected instance. */
  connect(): Promise<MssqlPoolCompat>;
  /** Creates a request outside a transaction. */
  request(): MssqlRequestCompat;
  /** Creates an explicit transaction bound to the pool. */
  transaction(): MssqlTransactionCompat;
};

/** Microsoft SQL Server request surface for materialized and streaming queries. */
export type MssqlRequestCompat = {
  /** Whether row values are emitted as positional arrays. */
  arrayRowMode: boolean;
  /** Registers a persistent recordset metadata listener. */
  on(
    event: 'recordset',
    listener: (columns: MssqlRecordsetCompat['columns']) => void,
  ): MssqlRequestCompat;
  /** Registers a one-time recordset metadata listener. */
  once(
    event: 'recordset',
    listener: (columns: MssqlRecordsetCompat['columns']) => void,
  ): MssqlRequestCompat;
  /** Registers the one-time successful completion listener. */
  once(event: 'done', listener: () => void): MssqlRequestCompat;
  /** Registers the one-time driver-error listener. */
  once(event: 'error', listener: (error: Error) => void): MssqlRequestCompat;
  /** Executes SQL and materializes its first recordset. */
  query(sql: string): Promise<MssqlQueryResultCompat>;
  /** Executes SQL as an async row stream with optional backpressure sizing. */
  toReadableStream(options?: {
    /** Maximum rows buffered before applying backpressure. */
    highWaterMark?: number;
  }): AsyncIterable<ExternalSqlCell[]>;
};

type MssqlTransactionCompat = {
  begin(): Promise<void>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  request(): MssqlRequestCompat;
};

/** Driver column metadata needed to recover array-row header order. */
export type MssqlColumnCompat = {
  /** Zero-based result position when supplied by the driver. */
  index?: number;
  /** Column label reported by SQL Server. */
  name: string;
  /** Driver type descriptor or descriptor factory. */
  type?:
    | {
        /** Driver type name used for output normalization. */
        name?: string;
      }
    | (() => unknown);
};

/** SQL Server array-row recordset plus optional column metadata. */
export type MssqlRecordsetCompat = {
  /** Column descriptors keyed by label or already ordered as an array. */
  columns?: Record<string, MssqlColumnCompat> | MssqlColumnCompat[];
} & Array<ExternalSqlCell[]>;

/** Materialized SQL Server query result surface consumed by the adapter. */
export type MssqlQueryResultCompat = {
  /** First result recordset, when the statement produces rows. */
  recordset?: MssqlRecordsetCompat;
};

/** Dynamically imported Microsoft SQL Server module surface. */
export type MssqlModuleCompat = {
  /** Connection-pool constructor accepting URI-derived settings. */
  ConnectionPool: new (options: {
    /** Optional login user. */
    user?: string;
    /** Optional login password. */
    password?: string;
    /** Server hostname or address. */
    server: string;
    /** Optional TCP port. */
    port?: number;
    /** Optional initial database. */
    database?: string;
    /** Whether result rows are positional arrays. */
    arrayRowMode?: boolean;
    /** Driver transport settings. */
    options?: {
      /** Whether the connection negotiates encrypted transport. */
      encrypt?: boolean;
      /** Whether TLS accepts an untrusted server certificate. */
      trustServerCertificate?: boolean;
    };
  }) => MssqlPoolCompat;
};

/** Minimal Oracle connection surface consumed by the adapter. */
export type OracleConnectionCompat = {
  /** Closes the database session. */
  close(): Promise<void>;
  /** Commits the active transaction. */
  commit(): Promise<void>;
  /** Executes SQL with positional binds and result-shape options. */
  execute(
    sql: string,
    binds?: unknown[],
    options?: OracleExecuteOptionsCompat,
  ): Promise<OracleExecuteResultCompat>;
  /** Rolls back the active transaction. */
  rollback(): Promise<void>;
};

type OracleColumnCompat = {
  dbType?: unknown;
  name: string;
};

type OracleExecuteOptionsCompat = {
  fetchArraySize?: number;
  outFormat?: number;
  resultSet?: boolean;
};

type OracleExecuteResultCompat = {
  metaData?: OracleColumnCompat[];
  resultSet?: OracleResultSetCompat;
  rows?: unknown[];
};

/** Pull-based Oracle result set used for bounded-memory queries. */
export type OracleResultSetCompat = {
  /** Releases the server-side cursor. */
  close(): Promise<void>;
  /** Fetches up to the requested number of rows. */
  getRows(count: number): Promise<unknown[]>;
};

/** Dynamically imported Oracle driver surface consumed by the adapter. */
export type OracleModuleCompat = {
  /** Oracle DATE type token used for exact output conversion. */
  DB_TYPE_DATE?: unknown;
  /** Opens a database connection from URI-derived credentials. */
  getConnection(options: {
    /** Optional login user. */
    user?: string;
    /** Optional login password. */
    password?: string;
    /** Oracle connect descriptor or service string. */
    connectString: string;
  }): Promise<OracleConnectionCompat>;
  /** Initializes an optional native Oracle client installation. */
  initOracleClient?(options?: Record<string, unknown>): void;
  /** Driver constant selecting positional array rows. */
  OUT_FORMAT_ARRAY: number;
};

/** Complete operation set implemented by every external SQL backend. */
export type ExternalSqlBackendOperations = {
  /** Executes non-query statements atomically where the driver supports transactions. */
  executeStatements: (
    connectionString: string,
    statements: readonly string[],
    engineOptions: ResolvedSqlEngineOptions,
  ) => Promise<void>;
  /** Executes one query and materializes its result. */
  executeQuery: (
    connectionString: string,
    query: string,
    engineOptions: ResolvedSqlEngineOptions,
  ) => Promise<ExternalSqlQueryResult | undefined>;
  /** Executes setup statements and queries within one backend lifecycle. */
  executeWorkflow: (
    connectionString: string,
    statements: readonly string[],
    queries: readonly string[],
    engineOptions: ResolvedSqlEngineOptions,
  ) => Promise<ExternalSqlQueryResult | undefined>;
  /** Streams one query as a header event followed by row events. */
  streamQuery: (
    connectionString: string,
    query: string,
    engineOptions: ResolvedSqlEngineOptions,
    executionOptions: ResolvedSqlExecutionOptions,
  ) => AsyncIterable<ExternalSqlQueryEvent>;
};

/** Scalar value returned from the Node SQLite compatibility layer. */
export type SqliteCell = string | number | bigint | null | Uint8Array;

/** Origin metadata for one prepared SQLite result column. */
export type SqliteColumnInfo = {
  /** Source-table column name, when SQLite can resolve it. */
  column: string | null;
  /** Source database name, when SQLite can resolve it. */
  database: string | null;
  /** Result label exposed to query consumers. */
  name: string;
  /** Source table name, when SQLite can resolve it. */
  table: string | null;
  /** Declared SQLite type, when available. */
  type: string | null;
};

/** Minimal SQLite database surface consumed by local SQL execution. */
export type SqliteDatabaseCompat = {
  /** Executes one or more SQL statements without returning rows. */
  exec(sql: string): void;
  /** Compiles SQL for metadata inspection or row iteration. */
  prepare(sql: string): SqliteStatementCompat;
};

/** Prepared SQLite query with explicit resource ownership. */
export type SqlitePreparedQuery = {
  /** Ordered result-column origin metadata. */
  columns: SqliteColumnInfo[];
  /** Lazy rows emitted as positional scalar arrays. */
  rows: Iterable<SqliteCell[]>;
  /** Releases the underlying prepared statement. */
  close(): void;
};

/** Cross-version Node SQLite statement surface used by the adapter. */
export type SqliteStatementCompat = {
  /** Materializes every result row. */
  all(): unknown[];
  /** Returns result-column metadata when the runtime supports it. */
  columns?: () => unknown[];
  /** Iterates result rows lazily when the runtime supports it. */
  iterate?: () => Iterable<unknown>;
  /** Executes a statement that does not need returned rows. */
  run(): unknown;
  /** Enables lossless bigint decoding when supported. */
  setReadBigInts?: (enabled: boolean) => void;
  /** Selects positional array rows when supported. */
  setReturnArrays?: (enabled: boolean) => void;
};
