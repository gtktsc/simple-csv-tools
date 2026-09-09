import type { ExternalSqlBackendOperations } from '@adapters/sql/backend-operations';
import {
  ExternalSqlCell,
  ExternalSqlQueryEvent,
  ExternalSqlQueryResult,
  MysqlConnectionCompat,
  MysqlModuleCompat,
  MysqlQueryStreamCompat,
} from '@adapters/sql/backend-types';

/**
 * Streams a MySQL query as positional rows with driver backpressure.
 *
 * Temporal values remain text and the connection closes when iteration completes
 * or the consumer stops early.
 *
 * @param {string} connectionString - MySQL SQLAlchemy-style URI.
 * @param {string} query - SQL query text.
 * @param {number} batchSize - Positive stream high-water row count.
 * @returns {AsyncIterable<ExternalSqlQueryEvent>} Header event followed by row events.
 * @throws {Error} When driver loading, connection, query, streaming, or cleanup fails.
 */
export async function* streamMysqlQuery(
  connectionString: string,
  query: string,
  batchSize: number,
): AsyncIterable<ExternalSqlQueryEvent> {
  const mysql = (await import('mysql2/promise')) as unknown as MysqlModuleCompat;
  const connection = await mysql.createConnection({
    uri: normalizeMysqlConnectionString(connectionString),
    dateStrings: true,
    rowsAsArray: true,
  });
  try {
    const pending = connection.connection.query({
      sql: query,
      rowsAsArray: true,
      dateStrings: true,
    });
    const stream = pending.stream({ highWaterMark: batchSize });
    const fields = await mysqlStreamFields(stream);
    if (fields.length > 0) {
      yield { kind: 'headers', headers: fields.map((field) => field.name) };
    }
    for await (const row of stream) {
      yield { kind: 'row', row: Array.from(row) };
    }
  } finally {
    await connection.end();
  }
}

const mysqlStreamFields = (stream: MysqlQueryStreamCompat): Promise<Array<{ name: string }>> => {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fields: Array<{ name: string }>): void => {
      if (!settled) {
        settled = true;
        resolve(fields);
      }
    };
    stream.once('fields', finish);
    stream.once('end', () => {
      finish([]);
    });
    stream.once('error', reject);
  });
};

/**
 * Opens a configured MySQL connection for one callback and always closes it.
 *
 * @template T
 * @param {string} connectionString - MySQL SQLAlchemy-style URI.
 * @param {(connection: MysqlConnectionCompat) => Promise<T>} callback - Operation owning the connection.
 * @returns {Promise<T>} Callback result after successful connection cleanup.
 * @throws {Error} When driver loading, connection, callback, or cleanup fails.
 */
export const withMysqlConnection = async <T>(
  connectionString: string,
  callback: (connection: MysqlConnectionCompat) => Promise<T>,
): Promise<T> => {
  const mysql = (await import('mysql2/promise')) as unknown as MysqlModuleCompat;
  const connection = await mysql.createConnection({
    uri: normalizeMysqlConnectionString(connectionString),
    dateStrings: true,
    rowsAsArray: true,
  });
  try {
    return await callback(connection);
  } finally {
    await connection.end();
  }
};

const normalizeMysqlConnectionString = (connectionString: string): string => {
  return connectionString.replace(/^mysql\+[^:]+:/, 'mysql:');
};

const mysqlQuery = async (
  connection: MysqlConnectionCompat,
  query: string,
): Promise<ExternalSqlQueryResult | undefined> => {
  const [rows, fields] = await connection.query({
    sql: query,
    rowsAsArray: true,
    dateStrings: true,
  });
  if (fields.length === 0) return undefined;
  return {
    headers: fields.map((field) => field.name),
    rows: Array.isArray(rows) ? (rows as ExternalSqlCell[][]) : [],
  };
};

const mysqlTransaction = async <T>(
  connectionString: string,
  operation: (connection: MysqlConnectionCompat) => Promise<T>,
): Promise<T> =>
  await withMysqlConnection(connectionString, async (connection) => {
    await connection.beginTransaction();
    try {
      const result = await operation(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    }
  });

/**
 * MySQL implementation of materialized, transactional, and streaming SQL operations.
 */
export const mysqlOperations: ExternalSqlBackendOperations = {
  executeStatements: async (connectionString, statements) => {
    await mysqlTransaction(connectionString, async (connection) => {
      for (const statement of statements) await connection.query(statement);
    });
  },
  executeQuery: async (connectionString, query) =>
    await withMysqlConnection(
      connectionString,
      async (connection) => await mysqlQuery(connection, query),
    ),
  executeWorkflow: async (connectionString, statements, queries) =>
    await mysqlTransaction(connectionString, async (connection) => {
      for (const statement of statements) await connection.query(statement);
      let lastResult: ExternalSqlQueryResult | undefined;
      for (const query of queries) lastResult = await mysqlQuery(connection, query);
      return lastResult;
    }),
  streamQuery: (connectionString, query, _engineOptions, executionOptions) =>
    streamMysqlQuery(connectionString, query, executionOptions.batchSize),
};
