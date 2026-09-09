import { createIfNotExistsStatement } from '@adapters/sql/backend-mssql';
import type { ExternalSqlBackendOperations } from '@adapters/sql/backend-operations';
import {
  ExternalSqlCell,
  ExternalSqlQueryEvent,
  OracleConnectionCompat,
  OracleModuleCompat,
  OracleResultSetCompat,
} from '@adapters/sql/backend-types';
import { localDateTimeText } from '@adapters/sql/backend-values';
import type { ResolvedSqlEngineOptions, SqlOptionValue } from '@adapters/sql/options';

/**
 * Streams an Oracle query through a pull-based result set.
 *
 * The result set and connection close when iteration completes or the consumer
 * stops early; Oracle DATE values are normalized before emission.
 *
 * @param {string} connectionString - Oracle SQLAlchemy-style URI.
 * @param {string} query - SQL query text, optionally terminated by semicolons.
 * @param {ResolvedSqlEngineOptions} engineOptions - Optional thick-client initialization.
 * @param {number} batchSize - Positive rows fetched from the result set per request.
 * @returns {AsyncIterable<ExternalSqlQueryEvent>} Header event followed by row events.
 * @throws {Error} When driver loading, initialization, execution, or cleanup fails.
 */
export async function* streamOracleQuery(
  connectionString: string,
  query: string,
  engineOptions: ResolvedSqlEngineOptions,
  batchSize: number,
): AsyncIterable<ExternalSqlQueryEvent> {
  const imported = (await import('oracledb')) as unknown as { default?: unknown };
  const oracle = (imported.default ?? imported) as OracleModuleCompat;
  configureOracleClient(oracle, engineOptions);
  const connection = await oracle.getConnection(oracleConfig(connectionString));
  let resultSet: OracleResultSetCompat | undefined;
  try {
    const result = await connection.execute(oracleSql(query), [], {
      fetchArraySize: batchSize,
      outFormat: oracle.OUT_FORMAT_ARRAY,
      resultSet: true,
    });
    const columns = result.metaData ?? [];
    if (columns.length > 0) {
      yield { kind: 'headers', headers: columns.map((column) => oracleHeader(column.name)) };
    }
    resultSet = result.resultSet;
    if (!resultSet) {
      return;
    }
    while (true) {
      const rows = await resultSet.getRows(batchSize);
      for (const row of rows) {
        yield {
          kind: 'row',
          row: Array.isArray(row) ? row.map((value) => oracleCell(value as ExternalSqlCell)) : [],
        };
      }
      if (rows.length < batchSize) {
        break;
      }
    }
  } finally {
    await resultSet?.close();
    await connection.close();
  }
}

/**
 * Opens a configured Oracle connection for one callback and always closes it.
 *
 * @template T
 * @param {string} connectionString - Oracle SQLAlchemy-style URI.
 * @param {(connection: OracleConnectionCompat, oracle: OracleModuleCompat) => Promise<T>} callback - Operation owning the connection and driver module.
 * @param {ResolvedSqlEngineOptions} engineOptions - Optional thick-client initialization.
 * @returns {Promise<T>} Callback result after successful connection cleanup.
 * @throws {Error} When driver loading, initialization, connection, callback, or cleanup fails.
 */
export const withOracleConnection = async <T>(
  connectionString: string,
  callback: (connection: OracleConnectionCompat, oracle: OracleModuleCompat) => Promise<T>,
  engineOptions: ResolvedSqlEngineOptions = {},
): Promise<T> => {
  const imported = (await import('oracledb')) as unknown as { default?: unknown };
  const oracle = (imported.default ?? imported) as OracleModuleCompat;
  configureOracleClient(oracle, engineOptions);
  const connection = await oracle.getConnection(oracleConfig(connectionString));
  try {
    return await callback(connection, oracle);
  } finally {
    await connection.close();
  }
};

const configureOracleClient = (
  oracle: OracleModuleCompat,
  engineOptions: ResolvedSqlEngineOptions,
): void => {
  if (!engineOptions.thickMode) {
    return;
  }
  if (!oracle.initOracleClient) {
    throw new Error('Oracle thick mode is unavailable in the installed native driver.');
  }
  oracle.initOracleClient(
    engineOptions.thickMode === true
      ? undefined
      : mapOracleThickModeOptions(engineOptions.thickMode),
  );
};

const mapOracleThickModeOptions = (
  options: Readonly<Record<string, SqlOptionValue>>,
): Record<string, unknown> => {
  return Object.fromEntries(
    Object.entries(options).map(([key, value]) => [
      key.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()),
      value,
    ]),
  );
};

const oracleConfig = (
  connectionString: string,
): { user?: string; password?: string; connectString: string } => {
  const url = new URL(connectionString);
  const service = url.searchParams.get('service_name') ?? url.pathname.replace(/^\//, '');
  const connectString = `${url.hostname}${url.port ? `:${url.port}` : ''}${service ? `/${service}` : ''}`;
  return {
    user: decodeURIComponent(url.username || ''),
    password: decodeURIComponent(url.password || ''),
    connectString,
  };
};

/**
 * Executes Oracle-compatible DDL or SQLAlchemy-style conditional table statements.
 *
 * `DROP TABLE IF EXISTS` and `CREATE TABLE IF NOT EXISTS` are translated to
 * Oracle error-code handling without hiding unrelated failures.
 *
 * @param {OracleConnectionCompat} connection - Open Oracle session.
 * @param {string} statement - SQL statement to translate and execute.
 * @returns {Promise<void>} Resolves after successful execution or ignored table state.
 * @throws {Error} When execution fails for any non-ignored Oracle error.
 */
export const executeOracleStatement = async (
  connection: OracleConnectionCompat,
  statement: string,
): Promise<void> => {
  const dropMatch = /^DROP TABLE IF EXISTS\s+(.+?);?\s*$/i.exec(statement.trim());
  if (dropMatch) {
    try {
      await connection.execute(`DROP TABLE ${dropMatch[1]} PURGE`);
    } catch (error) {
      if (!isOracleMissingTable(error)) {
        throw error;
      }
    }
    return;
  }
  const create = createIfNotExistsStatement(statement);
  try {
    await connection.execute(oracleExecutableSql(create.sql));
  } catch (error) {
    if (!create.ignoreExisting || !isOracleExistingTable(error)) {
      throw error;
    }
  }
};

/**
 * Removes terminal semicolons that Oracle's execute API rejects.
 *
 * @param {string} sql - SQL statement or query text.
 * @returns {string} Executable text without trailing semicolon syntax.
 */
export const oracleSql = (sql: string): string => {
  return sql.replace(/;+\s*$/, '');
};

const oracleExecutableSql = (sql: string): string => {
  return oracleSql(sql).replace(/\bVARCHAR\b(?!\s*\()/g, 'VARCHAR2(4000)');
};

const isOracleMissingTable = (error: unknown): boolean => {
  return error instanceof Error && /\bORA-00942\b/.test(error.message);
};

const isOracleExistingTable = (error: unknown): boolean => {
  return error instanceof Error && /\bORA-00955\b/.test(error.message);
};

/**
 * Normalizes Oracle DATE driver values while preserving every other SQL scalar.
 *
 * @param {ExternalSqlCell} value - Native scalar returned by the driver.
 * @returns {ExternalSqlCell} Local datetime text for Date instances, otherwise original value.
 */
export const oracleCell = (value: ExternalSqlCell): ExternalSqlCell => {
  if (value instanceof Date) {
    return localDateTimeText(value);
  }
  return value;
};

/**
 * Applies Oracle's lowercase convention only to unquoted uppercase identifiers.
 *
 * @param {string} name - Column label reported by Oracle metadata.
 * @returns {string} Lowercase unquoted label or preserved mixed-case label.
 */
export const oracleHeader = (name: string): string => {
  return name === name.toUpperCase() ? name.toLowerCase() : name;
};

const oracleQuery = async (
  connection: OracleConnectionCompat,
  oracle: OracleModuleCompat,
  query: string,
): Promise<import('@adapters/sql/backend-types').ExternalSqlQueryResult | undefined> => {
  const result = await connection.execute(oracleSql(query), [], {
    outFormat: oracle.OUT_FORMAT_ARRAY,
  });
  const columns = result.metaData ?? [];
  if (columns.length === 0) return undefined;
  return {
    headers: columns.map((column) => oracleHeader(column.name)),
    rows: (result.rows ?? []).map((row) =>
      Array.isArray(row) ? row.map((value) => oracleCell(value as ExternalSqlCell)) : [],
    ),
  };
};

const oracleTransaction = async <T>(
  connectionString: string,
  engineOptions: ResolvedSqlEngineOptions,
  operation: (connection: OracleConnectionCompat, oracle: OracleModuleCompat) => Promise<T>,
): Promise<T> =>
  await withOracleConnection(
    connectionString,
    async (connection, oracle) => {
      try {
        const result = await operation(connection, oracle);
        await connection.commit();
        return result;
      } catch (error) {
        await connection.rollback();
        throw error;
      }
    },
    engineOptions,
  );

/**
 * Oracle implementation of materialized, transactional, and streaming SQL operations.
 */
export const oracleOperations: ExternalSqlBackendOperations = {
  executeStatements: async (connectionString, statements, engineOptions) => {
    await oracleTransaction(connectionString, engineOptions, async (connection) => {
      for (const statement of statements) await executeOracleStatement(connection, statement);
    });
  },
  executeQuery: async (connectionString, query, engineOptions) =>
    await withOracleConnection(
      connectionString,
      async (connection, oracle) => await oracleQuery(connection, oracle, query),
      engineOptions,
    ),
  executeWorkflow: async (connectionString, statements, queries, engineOptions) =>
    await oracleTransaction(connectionString, engineOptions, async (connection, oracle) => {
      for (const statement of statements) await executeOracleStatement(connection, statement);
      let lastResult: import('@adapters/sql/backend-types').ExternalSqlQueryResult | undefined;
      for (const query of queries) lastResult = await oracleQuery(connection, oracle, query);
      return lastResult;
    }),
  streamQuery: (connectionString, query, engineOptions, executionOptions) =>
    streamOracleQuery(connectionString, query, engineOptions, executionOptions.batchSize),
};
