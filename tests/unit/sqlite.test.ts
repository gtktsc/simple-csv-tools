import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  loadNodeSqlite,
  prepareSqliteQuery,
  sqliteDatabaseName,
  sqliteOperationalErrorMessage,
} from '@adapters/sql/sqlite';

describe('SQLite compatibility helpers', () => {
  afterEach(() => {
    vi.doUnmock('node:sqlite');
  });

  it('loads node:sqlite while suppressing only its experimental warning', async () => {
    const forwarded = vi.fn();
    const originalEmitWarning = Reflect.get(process, 'emitWarning');
    process.emitWarning = forwarded;
    vi.doMock('node:sqlite', () => {
      process.emitWarning('SQLite is experimental', 'ExperimentalWarning');
      process.emitWarning('keep this warning', 'Warning');
      process.emitWarning(new Error('keep options warning'), { type: 'Warning' });
      return { DatabaseSync: vi.fn() };
    });

    try {
      const sqlite = await loadNodeSqlite();

      expect(sqlite?.DatabaseSync).toBeTypeOf('function');
      expect(forwarded).toHaveBeenCalledTimes(2);
      expect(forwarded).toHaveBeenNthCalledWith(1, 'keep this warning', 'Warning');
      expect(forwarded).toHaveBeenNthCalledWith(2, expect.any(Error), { type: 'Warning' });
      expect(Reflect.get(process, 'emitWarning')).toBe(forwarded);
    } finally {
      process.emitWarning = originalEmitWarning;
    }
  });

  it('returns undefined and restores warnings when node:sqlite cannot load', async () => {
    const originalEmitWarning = Reflect.get(process, 'emitWarning');
    vi.doMock('node:sqlite', () => {
      throw new Error('node:sqlite unavailable');
    });

    expect(await loadNodeSqlite()).toBeUndefined();
    expect(Reflect.get(process, 'emitWarning')).toBe(originalEmitWarning);
  });

  it('restores warnings when concurrent node:sqlite imports fail', async () => {
    const originalEmitWarning = Reflect.get(process, 'emitWarning');
    vi.doMock('node:sqlite', () => {
      throw new Error('node:sqlite unavailable');
    });

    try {
      await expect(Promise.all([loadNodeSqlite(), loadNodeSqlite()])).resolves.toEqual([
        undefined,
        undefined,
      ]);
      expect(Reflect.get(process, 'emitWarning')).toBe(originalEmitWarning);
    } finally {
      process.emitWarning = originalEmitWarning;
    }
  });

  it('formats SQLAlchemy-compatible operational errors', () => {
    expect(
      sqliteOperationalErrorMessage(new Error('no such table: missing'), 'SELECT * FROM missing'),
    ).toBe(
      'OperationalError: (sqlite3.OperationalError) no such table: missing\n' +
        '[SQL: SELECT * FROM missing]\n' +
        '(Background on this error at: https://sqlalche.me/e/20/e3q8)',
    );
    expect(sqliteOperationalErrorMessage('database is locked', 'COMMIT')).toContain(
      'OperationalError: (sqlite3.OperationalError) database is locked\n[SQL: COMMIT]',
    );
  });

  it('maps supported SQLite URLs to memory, relative, decoded, and absolute names', () => {
    const cwd = '/workspace/project';

    expect(sqliteDatabaseName(undefined, cwd)).toBe(':memory:');
    expect(sqliteDatabaseName('', cwd)).toBe(':memory:');
    expect(sqliteDatabaseName('sqlite://', cwd)).toBe(':memory:');
    expect(sqliteDatabaseName('sqlite:///:memory:', cwd)).toBe(':memory:');
    expect(sqliteDatabaseName('postgresql://localhost/db', cwd)).toBeUndefined();
    expect(sqliteDatabaseName('sqlite://relative.db', cwd)).toBeUndefined();
    expect(sqliteDatabaseName('sqlite:///data%20set.db', cwd)).toBe(resolve(cwd, 'data set.db'));
    expect(sqliteDatabaseName('sqlite:////tmp/data.db', cwd)).toBe('/tmp/data.db');
  });

  it('reads duplicate and empty-result columns without post-22.13 statement APIs', () => {
    const database = objectRowSqliteDatabase(
      [
        { cid: 0, name: 'a', type: '', notnull: 0, dflt_value: null, pk: 0, hidden: 0 },
        { cid: 1, name: 'a:1', type: '', notnull: 0, dflt_value: null, pk: 0, hidden: 0 },
      ],
      [{ a: 1, 'a:1': 2 }],
    );

    const prepared = prepareSqliteQuery(database, 'select 1 as a, 2 as a', { stream: true });
    try {
      expect(prepared.columns.map((column) => column.name)).toEqual(['a', 'a']);
      expect([...prepared.rows]).toEqual([[1, 2]]);
    } finally {
      prepared.close();
      prepared.close();
    }

    const distinctDatabase = objectRowSqliteDatabase(
      [
        { cid: 0, name: 'a', type: '', notnull: 0, dflt_value: null, pk: 0, hidden: 0 },
        { cid: 1, name: 'a:1', type: '', notnull: 0, dflt_value: null, pk: 0, hidden: 0 },
      ],
      [{ a: 1, 'a:1': 2 }],
    );
    const distinct = prepareSqliteQuery(distinctDatabase, 'select 1 as a, 2 as "a:1"');
    try {
      expect(distinct.columns.map((column) => column.name)).toEqual(['a', 'a:1']);
    } finally {
      distinct.close();
    }

    const emptyDatabase = objectRowSqliteDatabase(
      [{ cid: 0, name: 'value', type: 'INTEGER', notnull: 0, dflt_value: null, pk: 0, hidden: 0 }],
      [],
    );
    const empty = prepareSqliteQuery(emptyDatabase, 'select 1 as value where 0');
    try {
      expect(empty.columns.map((column) => ({ name: column.name, type: column.type }))).toEqual([
        { name: 'value', type: 'INTEGER' },
      ]);
      expect([...empty.rows]).toEqual([]);
    } finally {
      empty.close();
    }
  });

  it('uses modern array-row metadata, streaming, and command execution APIs', () => {
    const streamed = modernSqliteDatabase(
      [
        { column: 'source', database: 'main', name: 'value', table: 'items', type: 'INTEGER' },
        { name: 42 },
        null,
      ],
      [
        [1, null, null],
        [2, null, null],
      ],
    );
    const prepared = prepareSqliteQuery(streamed.database, 'select value from items', {
      stream: true,
    });

    expect(prepared.columns).toEqual([
      { column: 'source', database: 'main', name: 'value', table: 'items', type: 'INTEGER' },
      { column: null, database: null, name: '', table: null, type: null },
      { column: null, database: null, name: '', table: null, type: null },
    ]);
    expect([...prepared.rows]).toEqual([
      [1, null, null],
      [2, null, null],
    ]);
    expect(streamed.statement.setReadBigInts).toHaveBeenCalledWith(true);
    expect(streamed.statement.setReturnArrays).toHaveBeenCalledWith(true);
    expect(streamed.statement.iterate).toHaveBeenCalledOnce();

    const command = modernSqliteDatabase([], []);
    const empty = prepareSqliteQuery(command.database, 'vacuum');
    expect(empty.columns).toEqual([]);
    expect([...empty.rows]).toEqual([]);
    expect(command.statement.run).toHaveBeenCalledOnce();
    empty.close();
  });

  it('validates array and object row shapes', () => {
    const modern = modernSqliteDatabase([{ name: 'value' }], [{ value: 1 }]);
    const modernPrepared = prepareSqliteQuery(modern.database, 'select 1 as value');
    expect(() => [...modernPrepared.rows]).toThrow(
      new TypeError('SQLite array-row mode returned a non-array row'),
    );

    const objectRowArrayDatabase = objectRowSqliteDatabase([{ name: 'value', type: null }], [[1]]);
    const arrayPrepared = prepareSqliteQuery(objectRowArrayDatabase, 'select 1 as value');
    expect([...arrayPrepared.rows]).toEqual([[1]]);
    arrayPrepared.close();

    const objectRowInvalidDatabase = objectRowSqliteDatabase([{ name: 'value', type: null }], [1]);
    const invalidPrepared = prepareSqliteQuery(objectRowInvalidDatabase, 'select 1 as value');
    expect(() => [...invalidPrepared.rows]).toThrow(
      new TypeError('SQLite object-row mode returned a non-object row'),
    );
    invalidPrepared.close();
  });

  it('falls back to direct object rows when a temporary view is unavailable', () => {
    const statement = {
      all: vi.fn(() => [{ value: 1 }]),
      run: vi.fn(),
      setReadBigInts: vi.fn(),
    };
    const database = {
      exec: vi.fn(),
      prepare: vi.fn((sql: string) => {
        if (sql.startsWith('CREATE TEMP VIEW ')) throw new Error('views disabled');
        return statement;
      }),
    };

    const prepared = prepareSqliteQuery(database, 'select 1 as value');
    expect(prepared.columns).toEqual([
      { column: null, database: null, name: 'value', table: null, type: null },
    ]);
    expect([...prepared.rows]).toEqual([[1]]);
    prepared.close();

    statement.all.mockReturnValueOnce([]);
    const empty = prepareSqliteQuery(database, 'select 1 where 0');
    expect(empty.columns).toEqual([]);
    expect([...empty.rows]).toEqual([]);
    empty.close();
  });

  it('normalizes primitive object-row metadata', () => {
    const database = objectRowSqliteDatabase([null], [{ '': 1 }]);
    const prepared = prepareSqliteQuery(database, 'select 1');
    expect(prepared.columns).toEqual([
      { column: null, database: null, name: '', table: null, type: null },
    ]);
    expect([...prepared.rows]).toEqual([[1]]);
    prepared.close();
  });

  it('cleans up a created temporary view when metadata lookup fails', () => {
    const queryStatement = { all: vi.fn(() => []), run: vi.fn() };
    const database = {
      exec: vi.fn(() => {
        throw new Error('cleanup failed');
      }),
      prepare: vi.fn((sql: string) => {
        if (sql.startsWith('CREATE TEMP VIEW ')) return { all: vi.fn(() => []), run: vi.fn() };
        if (sql.startsWith('PRAGMA table_xinfo')) throw new Error('metadata failed');
        return queryStatement;
      }),
    };

    const prepared = prepareSqliteQuery(database, 'select 1 where 0;');
    expect(prepared.columns).toEqual([]);
    expect(database.exec).toHaveBeenCalledOnce();
  });
});

const modernSqliteDatabase = (metadata: unknown[], rows: unknown[]) => {
  const statement = {
    all: vi.fn(() => rows),
    columns: vi.fn(() => metadata),
    iterate: vi.fn(() => rows.values()),
    run: vi.fn(),
    setReadBigInts: vi.fn(),
    setReturnArrays: vi.fn(),
  };
  return {
    database: { exec: vi.fn(), prepare: vi.fn(() => statement) },
    statement,
  };
};

const objectRowSqliteDatabase = (metadata: unknown[], rows: unknown[]) => {
  return {
    exec: vi.fn(),
    prepare: vi.fn((sql: string) => {
      if (sql.startsWith('CREATE TEMP VIEW ')) {
        return { all: vi.fn(() => []), run: vi.fn() };
      }
      if (sql.startsWith('PRAGMA table_xinfo')) {
        return { all: vi.fn(() => metadata), run: vi.fn(), setReadBigInts: vi.fn() };
      }
      if (sql.startsWith('SELECT * FROM ')) {
        return {
          all: vi.fn(() => rows),
          iterate: vi.fn(() => rows.values()),
          run: vi.fn(),
          setReadBigInts: vi.fn(),
        };
      }
      return {
        all: vi.fn(() => rows),
        run: vi.fn(),
        setReadBigInts: vi.fn(),
      };
    }),
  };
};
