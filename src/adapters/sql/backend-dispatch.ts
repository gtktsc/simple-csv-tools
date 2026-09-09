import { mssqlOperations } from '@adapters/sql/backend-mssql';
import { mysqlOperations } from '@adapters/sql/backend-mysql';
import type { ExternalSqlBackendOperations } from '@adapters/sql/backend-operations';
import { oracleOperations } from '@adapters/sql/backend-oracle';
import { postgresOperations } from '@adapters/sql/backend-postgres';
import {
  externalSqlBackendName,
  redactConnectionStringUserInfo,
} from '@adapters/sql/backend-selection';
import type { ExternalSqlQueryEvent, ExternalSqlQueryResult } from '@adapters/sql/backend-types';
import type { ResolvedSqlEngineOptions, ResolvedSqlExecutionOptions } from '@adapters/sql/options';

export { externalSqlCellText, stringifyExternalSqlRows } from '@adapters/sql/backend-output';
export {
  externalSqlBackendName,
  redactConnectionStringUserInfo,
} from '@adapters/sql/backend-selection';

const backendOperations = (connectionString: string): ExternalSqlBackendOperations => {
  const backend = externalSqlBackendName(connectionString);
  if (backend === 'postgresql') return postgresOperations;
  if (backend === 'mysql') return mysqlOperations;
  if (backend === 'mssql') return mssqlOperations;
  if (backend === 'oracle') return oracleOperations;
  throw new Error(
    `Unsupported SQLAlchemy connection string: ${redactConnectionStringUserInfo(connectionString)}`,
  );
};

/**
 * Executes non-query statements through the backend selected by connection URI.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {readonly string[]} statements - SQL statements executed in order.
 * @param {ResolvedSqlEngineOptions} engineOptions - Backend initialization settings.
 * @returns {Promise<void>} Resolves after commit and connection cleanup.
 * @throws {Error} When backend selection, execution, or commit fails.
 */
export const executeExternalSqlStatements = async (
  connectionString: string,
  statements: readonly string[],
  engineOptions: ResolvedSqlEngineOptions = {},
): Promise<void> => {
  await backendOperations(connectionString).executeStatements(
    connectionString,
    statements,
    engineOptions,
  );
};

/**
 * Executes and materializes one external query through URI-selected dispatch.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {string} query - SQL query text.
 * @param {ResolvedSqlEngineOptions} engineOptions - Backend initialization settings.
 * @returns {Promise<ExternalSqlQueryResult | undefined>} First row-producing result, if any.
 * @throws {Error} When backend selection, execution, or cleanup fails.
 */
export const executeExternalSqlQuery = async (
  connectionString: string,
  query: string,
  engineOptions: ResolvedSqlEngineOptions = {},
): Promise<ExternalSqlQueryResult | undefined> =>
  await backendOperations(connectionString).executeQuery(connectionString, query, engineOptions);

/**
 * Runs setup statements and queries within one external backend lifecycle.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {readonly string[]} statements - Setup statements executed before queries.
 * @param {readonly string[]} queries - Queries executed in order.
 * @param {ResolvedSqlEngineOptions} engineOptions - Backend initialization settings.
 * @returns {Promise<ExternalSqlQueryResult | undefined>} Last row-producing result, if any.
 * @throws {Error} When backend selection, execution, transaction, or cleanup fails.
 */
export const executeExternalSqlWorkflow = async (
  connectionString: string,
  statements: readonly string[],
  queries: readonly string[],
  engineOptions: ResolvedSqlEngineOptions = {},
): Promise<ExternalSqlQueryResult | undefined> =>
  await backendOperations(connectionString).executeWorkflow(
    connectionString,
    statements,
    queries,
    engineOptions,
  );

/**
 * Streams one external query as headers followed by positional rows.
 *
 * @param {string} connectionString - SQLAlchemy-style database URI.
 * @param {string} query - SQL query text.
 * @param {ResolvedSqlEngineOptions} engineOptions - Backend initialization settings.
 * @param {ResolvedSqlExecutionOptions} executionOptions - Batch and streaming controls.
 * @returns {AsyncIterable<ExternalSqlQueryEvent>} Ordered query events with bounded buffering.
 * @throws {Error} When backend selection, execution, or cleanup fails.
 */
export async function* streamExternalSqlQuery(
  connectionString: string,
  query: string,
  engineOptions: ResolvedSqlEngineOptions,
  executionOptions: ResolvedSqlExecutionOptions,
): AsyncIterable<ExternalSqlQueryEvent> {
  yield* backendOperations(connectionString).streamQuery(
    connectionString,
    query,
    engineOptions,
    executionOptions,
  );
}
