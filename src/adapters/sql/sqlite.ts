import { isAbsolute, resolve } from 'node:path';

import type {
  SqliteCell,
  SqliteColumnInfo,
  SqliteDatabaseCompat,
  SqlitePreparedQuery,
  SqliteStatementCompat,
} from '@adapters/sql/types';

export type {
  SqliteCell,
  SqliteColumnInfo,
  SqliteDatabaseCompat,
  SqlitePreparedQuery,
} from '@adapters/sql/types';

let objectRowViewSequence = 0;
let pendingSqliteImport: Promise<typeof import('node:sqlite') | undefined> | undefined;

/**
 * Loads Node's built-in SQLite module without leaking its experimental warning.
 *
 * Concurrent callers share warning suppression; unrelated warnings are forwarded
 * and the original handler is restored even when dynamic import fails.
 *
 * @returns {Promise<typeof import('node:sqlite') | undefined>} SQLite module or undefined when unavailable.
 */
export const loadNodeSqlite = (): Promise<typeof import('node:sqlite') | undefined> => {
  pendingSqliteImport ??= importNodeSqlite().finally(() => {
    pendingSqliteImport = undefined;
  });
  return pendingSqliteImport;
};

const importNodeSqlite = async (): Promise<typeof import('node:sqlite') | undefined> => {
  // Keep exact function reference for restoration; bind only the forwarding call.
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const originalEmitWarning = process.emitWarning;
  const emitWarning = originalEmitWarning.bind(process) as (
    warning: string | Error,
    ...args: unknown[]
  ) => void;
  process.emitWarning = (warning: string | Error, ...args: unknown[]) => {
    const type = typeof args[0] === 'string' ? args[0] : undefined;
    if (type === 'ExperimentalWarning' && String(warning).includes('SQLite')) {
      return;
    }
    emitWarning(warning, ...args);
  };

  try {
    return await import('node:sqlite');
  } catch {
    return undefined;
  } finally {
    process.emitWarning = originalEmitWarning;
  }
};

/**
 * Formats a SQLite failure with SQLAlchemy-compatible context and help URL.
 *
 * @param {unknown} error - Driver failure or rejection reason.
 * @param {string} query - SQL text that triggered the failure.
 * @returns {string} Multiline operational error message.
 */
export const sqliteOperationalErrorMessage = (error: unknown, query: string): string => {
  const message = error instanceof Error ? error.message : String(error);
  return `OperationalError: (sqlite3.OperationalError) ${message}
[SQL: ${query}]
(Background on this error at: https://sqlalche.me/e/20/e3q8)`;
};

/**
 * Resolves a SQLite connection URI to a memory name or filesystem path.
 *
 * @param {string | undefined} db - SQLite URI, missing local default, or unsupported URI.
 * @param {string} cwd - Working directory used for relative database paths.
 * @returns {string | undefined} Database name/path, or undefined for non-SQLite syntax.
 */
export const sqliteDatabaseName = (db: string | undefined, cwd: string): string | undefined => {
  if (!db || db === 'sqlite://' || db === 'sqlite:///:memory:') {
    return ':memory:';
  }
  if (!db.startsWith('sqlite:///')) {
    return undefined;
  }

  const rawPath = decodeURIComponent(db.slice('sqlite:///'.length));
  return isAbsolute(rawPath) ? rawPath : resolve(cwd, rawPath);
};

/**
 * Prepares a SQLite query with positional rows, origin metadata when available, and stable column names.
 * Call `close` to remove any temporary view used on older runtimes.
 *
 * @param {SqliteDatabaseCompat} database - Open synchronous SQLite database.
 * @param {string} query - SQL statement to prepare.
 * @param {object} options - Optional row materialization policy.
 * @param {boolean} [options.stream] - Whether supported runtimes should iterate lazily.
 * @returns {SqlitePreparedQuery} Column metadata, row iterable, and idempotent cleanup.
 * @throws {Error} When SQLite cannot prepare or execute the statement.
 */
export const prepareSqliteQuery = (
  database: SqliteDatabaseCompat,
  query: string,
  options: { stream?: boolean } = {},
): SqlitePreparedQuery => {
  const statement = database.prepare(query);
  statement.setReadBigInts?.(true);
  if (statement.setReturnArrays && statement.columns) {
    statement.setReturnArrays(true);
    const columns = normalizeColumns(statement.columns());
    if (columns.length === 0) {
      statement.run();
      return { columns, rows: [], close: () => {} };
    }
    const rows = options.stream && statement.iterate ? statement.iterate() : statement.all();
    return {
      columns,
      rows: arrayRows(rows),
      close: () => {},
    };
  }

  return prepareObjectRowSqliteQuery(database, statement, query, options.stream === true);
};

const prepareObjectRowSqliteQuery = (
  database: SqliteDatabaseCompat,
  statement: SqliteStatementCompat,
  query: string,
  stream: boolean,
): SqlitePreparedQuery => {
  const view = `__simpleCsvTools_query_${++objectRowViewSequence}`;
  let created = false;
  try {
    database.prepare(`CREATE TEMP VIEW "${view}" AS ${query.replace(/;+\s*$/, '')}`).run();
    created = true;
    const metadataStatement = database.prepare(`PRAGMA table_xinfo("${view}")`);
    metadataStatement.setReadBigInts?.(true);
    const metadata = metadataStatement.all().map(sqliteObjectRowColumnMetadata);
    const exposedNames = metadata.map((column) => column.name);
    const columns = metadata.map((column, index) => ({
      ...column,
      name: originalDuplicateColumnName(column.name, exposedNames.slice(0, index), query),
    }));
    const viewStatement = database.prepare(`SELECT * FROM "${view}"`);
    viewStatement.setReadBigInts?.(true);
    const rows = stream && viewStatement.iterate ? viewStatement.iterate() : viewStatement.all();
    let closed = false;
    return {
      columns,
      rows: objectRows(rows, exposedNames),
      close: () => {
        if (closed) return;
        closed = true;
        database.exec(`DROP VIEW IF EXISTS "${view}"`);
      },
    };
  } catch {
    if (created) {
      try {
        database.exec(`DROP VIEW IF EXISTS "${view}"`);
      } catch {
        // Ignore cleanup errors so the fallback query determines the result.
      }
    }
  }

  const rawRows = statement.all();
  const names = objectColumnNames(rawRows[0]);
  return {
    columns: names.map((name) => ({
      column: null,
      database: null,
      name,
      table: null,
      type: null,
    })),
    rows: objectRows(rawRows, names),
    close: () => {},
  };
};

const normalizeColumns = (values: unknown[]): SqliteColumnInfo[] => {
  return values.map((value) => {
    const column = isRecord(value) ? value : {};
    return {
      column: nullableString(column.column),
      database: nullableString(column.database),
      name: requiredString(column.name),
      table: nullableString(column.table),
      type: nullableString(column.type),
    };
  });
};

const sqliteObjectRowColumnMetadata = (value: unknown): SqliteColumnInfo => {
  const column = isRecord(value) ? value : {};
  return {
    column: null,
    database: null,
    name: requiredString(column.name),
    table: null,
    type: nullableString(column.type),
  };
};

const originalDuplicateColumnName = (
  name: string,
  preceding: readonly string[],
  query: string,
): string => {
  const duplicate = /^(.*):(\d+)$/.exec(name);
  return duplicate && preceding.includes(duplicate[1]) && !queryDeclaresColumnName(query, name)
    ? duplicate[1]
    : name;
};

const queryDeclaresColumnName = (query: string, name: string): boolean => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const bracketEscaped = escaped.replaceAll(']', ']]');
  const quoted = `(?:"${escaped.replaceAll('"', '""')}"|\\[${bracketEscaped}\\])`;
  return new RegExp(
    `(?:\\bas\\s+|(?:^|,)\\s*(?:[A-Za-z_][A-Za-z0-9_]*\\.)?)${quoted}(?=\\s*(?:,|\\bfrom\\b|$))`,
    'i',
  ).test(query.replace(/^\s*select\s+/i, ''));
};

function* arrayRows(values: Iterable<unknown>): Iterable<SqliteCell[]> {
  for (const value of values) {
    if (!Array.isArray(value))
      throw new TypeError('SQLite array-row mode returned a non-array row');
    yield value as SqliteCell[];
  }
}

function* objectRows(values: Iterable<unknown>, names: readonly string[]): Iterable<SqliteCell[]> {
  for (const value of values) {
    if (Array.isArray(value)) {
      yield value as SqliteCell[];
      continue;
    }
    if (!isRecord(value)) throw new TypeError('SQLite object-row mode returned a non-object row');
    yield names.map((name) => value[name] as SqliteCell);
  }
}

const objectColumnNames = (value: unknown): string[] => {
  return isRecord(value) ? Object.keys(value) : [];
};

const nullableString = (value: unknown): string | null => {
  return typeof value === 'string' ? value : null;
};

const requiredString = (value: unknown): string => {
  return typeof value === 'string' ? value : '';
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};
