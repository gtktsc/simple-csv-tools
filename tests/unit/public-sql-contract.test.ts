import { describe, expect, it } from 'vitest';

import {
  CsvRangeError,
  CsvSqlError,
  detectSqlBackend,
  querySql,
  querySqlite,
  streamSql,
} from '../../src/adapters/sql/index.js';

describe('public SQL adapter contract', () => {
  it('detects supported external backends without loading drivers', () => {
    expect(detectSqlBackend('postgresql://localhost/data')).toBe('postgresql');
    expect(detectSqlBackend('mysql://localhost/data')).toBe('mysql');
    expect(detectSqlBackend('sqlite:///:memory:')).toBeUndefined();
  });

  it('wraps invalid external connections without leaking credentials', async () => {
    const connection = 'unknown://user:secret@localhost/data';
    await expect(querySql(connection, 'select 1')).rejects.toMatchObject({
      code: 'ERR_CSV_SQL',
      message: 'SQL query failed',
      name: 'CsvSqlError',
    });
    await expect(querySql(connection, 'select 1')).rejects.not.toThrow('secret');
  });

  it('validates streaming batch size before loading a driver', async () => {
    const consume = async (): Promise<void> => {
      const events = streamSql('postgresql://localhost/data', 'select 1', { batchSize: 0 });
      await events[Symbol.asyncIterator]().next();
    };

    await expect(consume()).rejects.toBeInstanceOf(CsvRangeError);
  });

  it('queries local SQLite through the built-in adapter', async () => {
    await expect(querySqlite(':memory:', 'select 1 as value')).resolves.toEqual({
      headers: ['value'],
      rows: [[1n]],
    });
  });

  it('restores process warnings after concurrent local queries', async () => {
    const originalEmitWarning = Reflect.get(process, 'emitWarning');
    try {
      await expect(
        Promise.all([
          querySqlite(':memory:', 'select 1 as value'),
          querySqlite(':memory:', 'select 2 as value'),
        ]),
      ).resolves.toEqual([
        { headers: ['value'], rows: [[1n]] },
        { headers: ['value'], rows: [[2n]] },
      ]);
      expect(Reflect.get(process, 'emitWarning')).toBe(originalEmitWarning);
    } finally {
      process.emitWarning = originalEmitWarning;
    }
  });

  it('uses stable SQL errors for local failures', async () => {
    await expect(querySqlite(':memory:', 'invalid sql')).rejects.toBeInstanceOf(CsvSqlError);
  });
});
