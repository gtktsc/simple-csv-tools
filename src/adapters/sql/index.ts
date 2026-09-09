import {
  executeExternalSqlQuery,
  executeExternalSqlStatements,
  externalSqlBackendName,
  streamExternalSqlQuery,
} from '@adapters/sql/backends';
import { loadNodeSqlite, prepareSqliteQuery } from '@adapters/sql/sqlite';
import type {
  SqlBackend,
  SqlQueryEvent,
  SqlQueryOptions,
  SqlQueryResult,
} from '@csv-types/public-sql';
import type { ResolvedSqlEngineOptions } from '@csv-types/sql';
import { CsvRangeError, CsvSqlError } from '@services/errors';

export { CsvRangeError, CsvSqlError } from '@services/errors';
export type {
  SqlBackend,
  SqlCell,
  SqlQueryEvent,
  SqlQueryOptions,
  SqlQueryResult,
} from '@csv-types/public-sql';

const engineOptions = (options: SqlQueryOptions): ResolvedSqlEngineOptions => ({
  thickMode: options.oracleThickMode,
});

const validatedBatchSize = (batchSize: number | undefined): number => {
  if (batchSize === undefined) return 100;
  if (!Number.isInteger(batchSize) || batchSize <= 0) {
    throw new CsvRangeError('ERR_CSV_INVALID_VALUE', 'batchSize must be a positive integer', {
      path: 'batchSize',
    });
  }
  return batchSize;
};

const sqlFailure = (operation: string, cause: unknown): CsvSqlError =>
  new CsvSqlError('ERR_CSV_SQL', `${operation} failed`, { cause });

/**
 * Detects the supported external backend encoded by a connection URI.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @returns {SqlBackend | undefined} Recognized backend or undefined when unsupported.
 */
export const detectSqlBackend = (connectionString: string): SqlBackend | undefined =>
  externalSqlBackendName(connectionString);

/**
 * Executes and materializes one query using an optional external database driver.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {string} query - SQL query text.
 * @param {SqlQueryOptions} options - Oracle initialization and query controls.
 * @returns {Promise<SqlQueryResult | undefined>} Headers and rows, or undefined without a result.
 * @throws {CsvSqlError} When driver loading, query execution, or cleanup fails.
 */
export const querySql = async (
  connectionString: string,
  query: string,
  options: SqlQueryOptions = {},
): Promise<SqlQueryResult | undefined> => {
  try {
    return await executeExternalSqlQuery(connectionString, query, engineOptions(options));
  } catch (error) {
    throw sqlFailure('SQL query', error);
  }
};

/**
 * Streams one query using an optional external database driver.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {string} query - SQL query text.
 * @param {SqlQueryOptions} options - Oracle initialization and positive batch size.
 * @returns {AsyncIterable<SqlQueryEvent>} Header event followed by row events.
 * @throws {CsvRangeError | CsvSqlError} When options or driver execution fail.
 */
export async function* streamSql(
  connectionString: string,
  query: string,
  options: SqlQueryOptions = {},
): AsyncIterable<SqlQueryEvent> {
  try {
    yield* streamExternalSqlQuery(connectionString, query, engineOptions(options), {
      batchSize: validatedBatchSize(options.batchSize),
      noParameters: true,
      streamResults: true,
    });
  } catch (error) {
    if (error instanceof CsvRangeError) throw error;
    throw sqlFailure('SQL stream', error);
  }
}

/**
 * Executes statements atomically using an optional external database driver.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {readonly string[]} statements - SQL statements executed in order.
 * @param {SqlQueryOptions} options - Oracle initialization settings.
 * @returns {Promise<void>} Resolves after commit and connection cleanup.
 * @throws {CsvSqlError} When driver loading, execution, commit, or cleanup fails.
 */
export const executeSql = async (
  connectionString: string,
  statements: readonly string[],
  options: SqlQueryOptions = {},
): Promise<void> => {
  try {
    await executeExternalSqlStatements(connectionString, statements, engineOptions(options));
  } catch (error) {
    throw sqlFailure('SQL transaction', error);
  }
};

/**
 * Executes a buffered query against a local SQLite database path.
 *
 * @param {string} path - SQLite filename or `:memory:` database name.
 * @param {string} query - SQL statement to prepare and execute.
 * @returns {Promise<SqlQueryResult | undefined>} Headers and rows, or undefined without columns.
 * @throws {CsvSqlError} When SQLite is unavailable or query execution fails.
 */
export const querySqlite = async (
  path: string,
  query: string,
): Promise<SqlQueryResult | undefined> => {
  const sqlite = await loadNodeSqlite();
  if (!sqlite) throw new CsvSqlError('ERR_CSV_SQL', 'SQLite is unavailable in this Node runtime');
  const database = new sqlite.DatabaseSync(path);
  let prepared: ReturnType<typeof prepareSqliteQuery> | undefined;
  try {
    prepared = prepareSqliteQuery(database, query);
    if (prepared.columns.length === 0) return undefined;
    return {
      headers: prepared.columns.map(({ name }) => name),
      rows: [...prepared.rows],
    };
  } catch (error) {
    throw new CsvSqlError('ERR_CSV_SQL', 'SQLite query failed', { cause: error, path });
  } finally {
    prepared?.close();
    database.close();
  }
};
