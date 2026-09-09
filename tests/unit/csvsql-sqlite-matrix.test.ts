import { describe, expect, it } from 'vitest';

import {
  executeCsvsqlInsertWithSqlite,
  executeCsvsqlQueriesWithSqlite,
} from '@cli/commands/csvsql/sqlite';
import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import type { QueryTable } from '@csv-types/csvsql';

const args = (overrides: Partial<CsvsqlArgs> = {}): CsvsqlArgs => ({
  _: [],
  sqlDelimiter: ';',
  minColLen: 1,
  colLenMultiplier: 1,
  ...overrides,
});

const table: QueryTable = {
  name: 'items',
  table: {
    headers: ['flag', 'integer', 'decimal', 'number', 'datetime', 'text'],
    rows: [['True', '7', '1.20', 'Infinity', '2024-01-01T12:00:00', 'x'], []],
  },
  columnTypes: ['boolean', 'integer', 'decimal', 'number', 'datetime', 'text'],
  decimalScales: new Map([[2, 2]]),
};

describe('csvsql SQLite execution matrix', () => {
  it('returns undefined without a query and empty output for a mutation', async () => {
    await expect(
      executeCsvsqlQueriesWithSqlite([table], args(), process.cwd()),
    ).resolves.toBeUndefined();
    await expect(
      executeCsvsqlQueriesWithSqlite(
        [],
        args({ query: 'create table empty (id integer)' }),
        process.cwd(),
      ),
    ).resolves.toBe('');
  });

  it('binds every query-table type and missing cells', async () => {
    const output = await executeCsvsqlQueriesWithSqlite(
      [table],
      args({ query: 'select * from items' }),
      process.cwd(),
    );

    expect(output).toBe(
      'flag,integer,decimal,number,datetime,text\n1,7,1.20,,2024-01-01 12:00:00,x\n,,,,,\n',
    );
  });

  it('executes exact decimal callbacks', async () => {
    const output = await executeCsvsqlQueriesWithSqlite(
      [table],
      args({
        query:
          "select DECIMAL_SUM(decimal) as total, DECIMAL_ROUND('1.255', 2) as rounded from items",
      }),
      process.cwd(),
    );

    expect(output).toBe('total,rounded\n1.20,1.26\n');
  });

  it('translates compatibility LIKE literals', async () => {
    await expect(
      executeCsvsqlQueriesWithSqlite(
        [table],
        args({ query: 'select text from items where text like "x"' }),
        process.cwd(),
      ),
    ).resolves.toBe('text\nx\n');
  });

  it('formats bigint values from numeric SQLite declarations as floats', async () => {
    const output = await executeCsvsqlQueriesWithSqlite(
      [],
      args({
        query: [
          'create table numbers (value DECIMAL)',
          'insert into numbers values (1)',
          'select value from numbers',
        ],
      }),
      process.cwd(),
    );

    expect(output).toBe('value\n1.0\n');
  });

  it('normalizes query and CREATE TABLE failures', async () => {
    await expect(
      executeCsvsqlQueriesWithSqlite([], args({ query: 'select from' }), process.cwd()),
    ).rejects.toThrow('OperationalError');
    await expect(
      executeCsvsqlInsertWithSqlite(
        ['CREATE TABLE broken ('],
        ['broken'],
        args({ db: 'sqlite:///:memory:' }),
        process.cwd(),
      ),
    ).rejects.toThrow('[SQL: \nCREATE TABLE broken (\n\n]');
  });
});
