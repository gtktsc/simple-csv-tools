import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ResolvedSqlExecutionOptions } from '@csv-types/sql';

const executeQuery = vi.fn();
const executeStatements = vi.fn();
const streamQuery = vi.fn();
const loadSqlite = vi.fn();
const prepareQuery = vi.fn();

vi.mock('@adapters/sql/backends', () => ({
  executeExternalSqlQuery: executeQuery,
  executeExternalSqlStatements: executeStatements,
  externalSqlBackendName: () => 'postgresql',
  streamExternalSqlQuery: streamQuery,
}));

vi.mock('@adapters/sql/sqlite', () => ({
  loadNodeSqlite: loadSqlite,
  prepareSqliteQuery: prepareQuery,
}));

const { CsvRangeError, CsvSqlError, executeSql, querySql, querySqlite, streamSql } = await import(
  '../../src/adapters/sql/index.js'
);

beforeEach(() => {
  vi.clearAllMocks();
});

const collect = async <T>(values: AsyncIterable<T>): Promise<T[]> => {
  const collected: T[] = [];
  for await (const value of values) collected.push(value);
  return collected;
};

describe('public SQL facade matrix', () => {
  it('passes engine options through buffered queries', async () => {
    executeQuery.mockResolvedValue({ headers: ['value'], rows: [[1n]] });

    await expect(
      querySql('postgresql://localhost/db', 'select 1', { oracleThickMode: true }),
    ).resolves.toEqual({ headers: ['value'], rows: [[1n]] });
    expect(executeQuery).toHaveBeenCalledWith('postgresql://localhost/db', 'select 1', {
      thickMode: true,
    });
  });

  it('streams with default and explicit batch sizes', async () => {
    streamQuery.mockImplementation(async function* (
      _connection: string,
      _query: string,
      _engine: unknown,
      options: ResolvedSqlExecutionOptions,
    ) {
      yield { type: 'rows', rows: [[options.batchSize]] };
    });

    const defaults = await collect(streamSql('postgresql://localhost/db', 'select 1'));
    const explicit = await collect(
      streamSql('postgresql://localhost/db', 'select 1', { batchSize: 2 }),
    );

    expect(defaults).toEqual([{ type: 'rows', rows: [[100]] }]);
    expect(explicit).toEqual([{ type: 'rows', rows: [[2]] }]);
  });

  it.each([1.5, -1])('rejects invalid streaming batch size %s', async (batchSize) => {
    const consume = async () => collect(streamSql('postgresql://localhost/db', 'x', { batchSize }));

    await expect(consume()).rejects.toBeInstanceOf(CsvRangeError);
  });

  it('wraps backend streaming failures', async () => {
    streamQuery.mockImplementation(async function* () {
      yield await Promise.reject(new Error('driver failed'));
    });

    await expect(collect(streamSql('postgresql://localhost/db', 'x'))).rejects.toMatchObject({
      name: 'CsvSqlError',
      message: 'SQL stream failed',
    });
  });

  it('executes transactions and wraps transaction failures', async () => {
    executeStatements.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('failed'));
    await expect(executeSql('postgresql://localhost/db', ['select 1'])).resolves.toBeUndefined();
    await expect(executeSql('postgresql://localhost/db', ['bad'])).rejects.toBeInstanceOf(
      CsvSqlError,
    );
  });

  it('reports unavailable SQLite and closes no-column queries', async () => {
    loadSqlite.mockResolvedValueOnce(undefined);
    await expect(querySqlite(':memory:', 'select 1')).rejects.toThrow('SQLite is unavailable');

    const close = vi.fn();
    const databaseClose = vi.fn();
    loadSqlite.mockResolvedValueOnce({
      DatabaseSync: class {
        close = databaseClose;
      },
    });
    prepareQuery.mockReturnValueOnce({ columns: [], rows: [], close });
    await expect(querySqlite(':memory:', 'create table x (id)')).resolves.toBeUndefined();
    expect(close).toHaveBeenCalledOnce();
    expect(databaseClose).toHaveBeenCalledOnce();
  });
});
