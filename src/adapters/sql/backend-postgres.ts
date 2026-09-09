import { randomUUID } from 'node:crypto';

import type { ExternalSqlBackendOperations } from '@adapters/sql/backend-operations';
import {
  ExternalSqlCell,
  ExternalSqlQueryEvent,
  ExternalSqlQueryResult,
  PgClientCompat,
  PgModuleCompat,
} from '@adapters/sql/backend-types';

/**
 * Streams a PostgreSQL query through a transaction-scoped server cursor.
 *
 * Temporal OIDs remain exact text and cleanup rolls back the read transaction,
 * including when the consumer stops iteration early.
 *
 * @param {string} connectionString - PostgreSQL SQLAlchemy-style URI.
 * @param {string} query - SQL query used to declare the cursor.
 * @param {number} batchSize - Positive rows requested by each cursor fetch.
 * @returns {AsyncIterable<ExternalSqlQueryEvent>} Header event followed by row events.
 * @throws {Error} When driver loading, connection, query, or cleanup fails.
 */
export async function* streamPostgresQuery(
  connectionString: string,
  query: string,
  batchSize: number,
): AsyncIterable<ExternalSqlQueryEvent> {
  const pg = (await import('pg')) as unknown as PgModuleCompat;
  configurePostgresTypeParsers(pg);
  const client = new pg.Client({
    connectionString: normalizePostgresConnectionString(connectionString),
  });
  const cursor = `simple_csv_tools_${randomUUID().replaceAll('-', '')}`;
  let transactionStarted = false;
  await client.connect();
  try {
    await client.query('BEGIN');
    transactionStarted = true;
    await client.query(`DECLARE "${cursor}" NO SCROLL CURSOR FOR ${query.replace(/;+\s*$/, '')}`);
    let wroteHeaders = false;
    while (true) {
      const result = await client.query({
        text: `FETCH FORWARD ${batchSize} FROM "${cursor}"`,
        rowMode: 'array',
      });
      if (!wroteHeaders && result.fields.length > 0) {
        yield { kind: 'headers', headers: result.fields.map((field) => field.name) };
        wroteHeaders = true;
      }
      const rows = result.rows as ExternalSqlCell[][];
      for (const row of rows) {
        yield { kind: 'row', row };
      }
      if (rows.length < batchSize) {
        break;
      }
    }
  } finally {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback errors so they do not mask the initiating query or consumer error.
      }
    }
    await client.end();
  }
}

/**
 * Opens a configured PostgreSQL client for one callback and always closes it.
 *
 * @template T
 * @param {string} connectionString - PostgreSQL SQLAlchemy-style URI.
 * @param {(client: PgClientCompat) => Promise<T>} callback - Operation owning the connected client.
 * @returns {Promise<T>} Callback result after successful client cleanup.
 * @throws {Error} When driver loading, connection, callback, or cleanup fails.
 */
export const withPostgresClient = async <T>(
  connectionString: string,
  callback: (client: PgClientCompat) => Promise<T>,
): Promise<T> => {
  const pg = (await import('pg')) as unknown as PgModuleCompat;
  configurePostgresTypeParsers(pg);
  const client = new pg.Client({
    connectionString: normalizePostgresConnectionString(connectionString),
  });
  await client.connect();
  try {
    return await callback(client);
  } finally {
    await client.end();
  }
};

const configurePostgresTypeParsers = (pg: PgModuleCompat): void => {
  for (const oid of [1082, 1083, 1114, 1184, 1266]) {
    pg.types?.setTypeParser(oid, (value) => value);
  }
};

const normalizePostgresConnectionString = (connectionString: string): string => {
  return connectionString.replace(/^postgres(?:ql)?\+[^:]+:/, 'postgresql:');
};

const postgresQuery = async (
  client: PgClientCompat,
  query: string,
): Promise<ExternalSqlQueryResult | undefined> => {
  const result = await client.query({ text: query, rowMode: 'array' });
  if (result.fields.length === 0) return undefined;
  return {
    headers: result.fields.map((field) => field.name),
    rows: result.rows as ExternalSqlCell[][],
  };
};

const postgresTransaction = async <T>(
  connectionString: string,
  operation: (client: PgClientCompat) => Promise<T>,
): Promise<T> =>
  await withPostgresClient(connectionString, async (client) => {
    await client.query('BEGIN');
    try {
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  });

/**
 * PostgreSQL implementation of materialized, transactional, and streaming SQL operations.
 */
export const postgresOperations: ExternalSqlBackendOperations = {
  executeStatements: async (connectionString, statements) => {
    await postgresTransaction(connectionString, async (client) => {
      for (const statement of statements) await client.query(statement);
    });
  },
  executeQuery: async (connectionString, query) =>
    await withPostgresClient(
      connectionString,
      async (client) => await postgresQuery(client, query),
    ),
  executeWorkflow: async (connectionString, statements, queries) =>
    await postgresTransaction(connectionString, async (client) => {
      for (const statement of statements) await client.query(statement);
      let lastResult: ExternalSqlQueryResult | undefined;
      for (const query of queries) lastResult = await postgresQuery(client, query);
      return lastResult;
    }),
  streamQuery: (connectionString, query, _engineOptions, executionOptions) =>
    streamPostgresQuery(connectionString, query, executionOptions.batchSize),
};
