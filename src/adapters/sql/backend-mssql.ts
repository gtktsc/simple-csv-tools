import type { ExternalSqlBackendOperations } from '@adapters/sql/backend-operations';
import { externalSqlCellText } from '@adapters/sql/backend-output';
import {
  ExternalSqlCell,
  ExternalSqlQueryEvent,
  ExternalSqlQueryResult,
  MssqlColumnCompat,
  MssqlModuleCompat,
  MssqlPoolCompat,
  MssqlQueryResultCompat,
  MssqlRecordsetCompat,
  MssqlRequestCompat,
  MssqlTlsOptions,
} from '@adapters/sql/backend-types';

/**
 * Streams a Microsoft SQL Server query as ordered positional rows.
 *
 * Recordset metadata is awaited before the header event and the connection pool
 * closes when iteration completes or the consumer stops early.
 *
 * @param {string} connectionString - SQL Server SQLAlchemy-style URI.
 * @param {string} query - SQL query text.
 * @param {number} batchSize - Positive stream high-water row count.
 * @returns {AsyncIterable<ExternalSqlQueryEvent>} Header event followed by row events.
 * @throws {Error} When driver loading, connection, execution, streaming, or cleanup fails.
 */
export async function* streamMssqlQuery(
  connectionString: string,
  query: string,
  batchSize: number,
): AsyncIterable<ExternalSqlQueryEvent> {
  const imported = (await import('mssql')) as unknown as { default?: unknown };
  const mssql = (imported.default ?? imported) as MssqlModuleCompat;
  const pool = new mssql.ConnectionPool(mssqlConfig(connectionString));
  await pool.connect();
  try {
    const request = pool.request();
    request.arrayRowMode = true;
    const stream = request.toReadableStream({ highWaterMark: batchSize });
    const columnsPromise = mssqlStreamColumns(request);
    const queryPromise = request.query(query);
    const iterator = stream[Symbol.asyncIterator]();
    let nextRow = iterator.next();
    const columns = await columnsPromise;
    if (columns.length > 0) {
      yield { kind: 'headers', headers: columns.map((column) => column.name) };
    }
    while (true) {
      const result = await nextRow;
      if (result.done) break;
      yield {
        kind: 'row',
        row: Array.from(result.value).map((value, index) => mssqlCell(value, columns[index])),
      };
      nextRow = iterator.next();
    }
    await queryPromise;
  } finally {
    await pool.close();
  }
}

const mssqlStreamColumns = (request: MssqlRequestCompat): Promise<MssqlColumnCompat[]> => {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (columns: MssqlColumnCompat[]): void => {
      if (!settled) {
        settled = true;
        resolve(columns);
      }
    };
    request.once('recordset', (columns) => {
      finish(mssqlColumns(columns));
    });
    request.once('done', () => {
      finish([]);
    });
    request.once('error', reject);
  });
};

/**
 * Opens a configured SQL Server connection pool for one callback and always closes it.
 *
 * @template T
 * @param {string} connectionString - SQL Server SQLAlchemy-style URI.
 * @param {(pool: MssqlPoolCompat) => Promise<T>} callback - Operation owning the connected pool.
 * @returns {Promise<T>} Callback result after successful pool cleanup.
 * @throws {Error} When driver loading, connection, callback, or cleanup fails.
 */
export const withMssqlPool = async <T>(
  connectionString: string,
  callback: (pool: MssqlPoolCompat) => Promise<T>,
): Promise<T> => {
  const imported = (await import('mssql')) as unknown as { default?: unknown };
  const mssql = (imported.default ?? imported) as MssqlModuleCompat;
  const pool = new mssql.ConnectionPool(mssqlConfig(connectionString));
  await pool.connect();
  try {
    return await callback(pool);
  } finally {
    await pool.close();
  }
};

const mssqlConfig = (
  connectionString: string,
): ConstructorParameters<MssqlModuleCompat['ConnectionPool']>[0] => {
  const url = new URL(connectionString);
  const database = decodeURIComponent(url.pathname.replace(/^\//, '')) || undefined;
  return {
    user: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
    server: url.hostname,
    port: url.port ? Number(url.port) : undefined,
    database,
    arrayRowMode: true,
    options: resolveMssqlTlsOptions(connectionString),
  };
};

/**
 * Resolves strict boolean TLS query parameters from a SQL Server URI.
 *
 * Duplicate aliases and values other than `true` or `false` fail closed.
 *
 * @param {string} connectionString - SQL Server connection URI.
 * @returns {MssqlTlsOptions} Encryption and certificate-trust settings with safe defaults.
 * @throws {Error} When a TLS option is duplicated or malformed.
 */
export const resolveMssqlTlsOptions = (connectionString: string): MssqlTlsOptions => {
  const url = new URL(connectionString);
  return {
    encrypt: sqlUrlBoolean(url, ['encrypt'], true),
    trustServerCertificate: sqlUrlBoolean(
      url,
      ['trustServerCertificate', 'TrustServerCertificate'],
      false,
    ),
  };
};

const sqlUrlBoolean = (url: URL, names: readonly string[], fallback: boolean): boolean => {
  let resolved: boolean | undefined;
  for (const name of names) {
    for (const value of url.searchParams.getAll(name)) {
      let parsed: boolean;
      if (/^true$/i.test(value)) parsed = true;
      else if (/^false$/i.test(value)) parsed = false;
      else {
        throw new Error(`Invalid MSSQL URL option '${name}=${value}'. Expected 'true' or 'false'.`);
      }
      if (resolved !== undefined) {
        throw new Error(`MSSQL URL option '${names[0]}' must be provided once.`);
      }
      resolved = parsed;
    }
  }
  return resolved ?? fallback;
};

/**
 * Normalizes SQL Server recordset metadata to driver-reported column order.
 *
 * @param {MssqlRecordsetCompat['columns']} columns - Array or name-keyed metadata collection.
 * @returns {MssqlColumnCompat[]} Ordered descriptors, or an empty array when absent.
 */
export const mssqlColumns = (columns: MssqlRecordsetCompat['columns']): MssqlColumnCompat[] => {
  if (!columns) {
    return [];
  }
  if (Array.isArray(columns)) {
    return columns;
  }
  return Object.values(columns).sort((left, right) => (left.index ?? 0) - (right.index ?? 0));
};

/**
 * Converts a materialized SQL Server result to stable headers and positional rows.
 *
 * @param {MssqlQueryResultCompat} result - Native driver query result.
 * @returns {ExternalSqlQueryResult | undefined} Normalized result, or undefined without columns.
 */
export const mssqlQueryResult = (
  result: MssqlQueryResultCompat,
): ExternalSqlQueryResult | undefined => {
  const recordset = result.recordset;
  const columns = mssqlColumns(recordset?.columns);
  if (!recordset || columns.length === 0) {
    return undefined;
  }
  return {
    headers: columns.map((column) => column.name),
    rows: Array.from(recordset).map((row) =>
      row.map((value, index) => mssqlCell(value, columns[index])),
    ),
  };
};

/**
 * Converts SQL Server `Date` columns to date-only text without altering datetimes.
 *
 * @param {ExternalSqlCell} value - Native scalar returned by the driver.
 * @param {MssqlColumnCompat | undefined} column - Metadata for the scalar position.
 * @returns {ExternalSqlCell} Normalized date text or the original scalar.
 */
export const mssqlCell = (
  value: ExternalSqlCell,
  column: MssqlColumnCompat | undefined,
): ExternalSqlCell => {
  if (value instanceof Date && mssqlTypeName(column) === 'Date') {
    return externalSqlCellText(value).slice(0, 10);
  }
  return value;
};

const mssqlTypeName = (column: MssqlColumnCompat | undefined): string | undefined => {
  if (typeof column?.type === 'function') {
    return column.type.name;
  }
  return column?.type?.name;
};

/**
 * Executes SQL after translating idempotent table creation to SQL Server syntax.
 *
 * @param {MssqlRequestCompat} request - Request bound to a pool or transaction.
 * @param {string} statement - SQL statement to translate and execute.
 * @returns {Promise<void>} Resolves after the driver accepts the statement.
 * @throws {Error} When query execution fails.
 */
export const executeMssqlStatement = async (
  request: MssqlRequestCompat,
  statement: string,
): Promise<void> => {
  await request.query(mssqlExecutableStatement(statement));
};

const mssqlExecutableStatement = (statement: string): string => {
  const match = /^CREATE TABLE IF NOT EXISTS\s+(.+?)\s+\(/is.exec(statement);
  if (!match) {
    return statement;
  }
  const identifier = match[1];
  const create = statement.replace(/^CREATE TABLE IF NOT EXISTS\s+/i, 'CREATE TABLE ');
  return `IF OBJECT_ID(N'${identifier.replaceAll("'", "''")}', N'U') IS NULL\nBEGIN\n${create}\nEND;`;
};

const mssqlTransaction = async <T>(
  connectionString: string,
  operation: (transaction: ReturnType<MssqlPoolCompat['transaction']>) => Promise<T>,
): Promise<T> =>
  await withMssqlPool(connectionString, async (pool) => {
    const transaction = pool.transaction();
    await transaction.begin();
    try {
      const result = await operation(transaction);
      await transaction.commit();
      return result;
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
  });

/**
 * Microsoft SQL Server implementation of materialized, transactional, and streaming operations.
 */
export const mssqlOperations: ExternalSqlBackendOperations = {
  executeStatements: async (connectionString, statements) => {
    await mssqlTransaction(connectionString, async (transaction) => {
      for (const statement of statements) {
        await executeMssqlStatement(transaction.request(), statement);
      }
    });
  },
  executeQuery: async (connectionString, query) =>
    await withMssqlPool(connectionString, async (pool) => {
      const request = pool.request();
      request.arrayRowMode = true;
      return mssqlQueryResult(await request.query(query));
    }),
  executeWorkflow: async (connectionString, statements, queries) =>
    await mssqlTransaction(connectionString, async (transaction) => {
      for (const statement of statements) {
        await executeMssqlStatement(transaction.request(), statement);
      }
      let lastResult: ExternalSqlQueryResult | undefined;
      for (const query of queries) {
        const request = transaction.request();
        request.arrayRowMode = true;
        lastResult = mssqlQueryResult(await request.query(query));
      }
      return lastResult;
    }),
  streamQuery: (connectionString, query, _engineOptions, executionOptions) =>
    streamMssqlQuery(connectionString, query, executionOptions.batchSize),
};

/**
 * Removes portable `IF NOT EXISTS` syntax and records whether duplicate-table errors are ignorable.
 *
 * @param {string} statement - Candidate `CREATE TABLE` statement.
 * @returns {{ ignoreExisting: boolean; sql: string }} Executable SQL and duplicate policy.
 */
export const createIfNotExistsStatement = (
  statement: string,
): { ignoreExisting: boolean; sql: string } => {
  const sql = statement.replace(/^CREATE TABLE IF NOT EXISTS\s+/i, 'CREATE TABLE ');
  return { ignoreExisting: sql !== statement, sql };
};
