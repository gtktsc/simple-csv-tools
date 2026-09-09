import { beforeEach, describe, expect, it, vi } from 'vitest';

type PgResult = {
  fields: Array<{ name: string }>;
  rows: unknown[];
};

type MysqlResult = {
  fields: Array<{ name: string }>;
  rows: unknown;
};

type MssqlColumn = {
  index?: number;
  name: string;
  type?: { name?: string } | (() => unknown);
};

type MssqlRecordset = {
  columns?: MssqlColumn[] | Record<string, MssqlColumn>;
} & Array<unknown[]>;

type MssqlResult = {
  recordset?: MssqlRecordset;
};

type OracleResult = {
  metaData?: Array<{ name: string }>;
  rows?: unknown[];
};

type DriverState = {
  pg: {
    calls: Array<string | { text: string; rowMode?: string }>;
    connectionStrings: string[];
    connected: number;
    ended: number;
    failOn: string | undefined;
    parserOids: number[];
    results: PgResult[];
  };
  mysql: {
    began: number;
    calls: Array<string | { sql: string; rowsAsArray?: boolean; dateStrings?: boolean }>;
    commits: number;
    connectionOptions: Array<{ uri: string; rowsAsArray?: boolean; dateStrings?: boolean }>;
    ended: number;
    failOn: string | undefined;
    results: MysqlResult[];
    rollbacks: number;
  };
  mssql: {
    began: number;
    calls: string[];
    closed: number;
    commits: number;
    connected: number;
    failOn: string | undefined;
    poolOptions: unknown[];
    results: MssqlResult[];
    rollbacks: number;
    useDefaultExport: boolean;
  };
  oracle: {
    calls: Array<{ binds: unknown[] | undefined; options: unknown; sql: string }>;
    closed: number;
    commits: number;
    connectionOptions: Array<{ user?: string; password?: string; connectString: string }>;
    failures: Record<string, string>;
    initAvailable: boolean;
    initOptions: Array<Record<string, unknown> | undefined>;
    results: OracleResult[];
    rollbacks: number;
    useDefaultExport: boolean;
  };
};

const state = vi.hoisted<DriverState>(() => ({
  pg: {
    calls: [],
    connectionStrings: [],
    connected: 0,
    ended: 0,
    failOn: undefined,
    parserOids: [],
    results: [],
  },
  mysql: {
    began: 0,
    calls: [],
    commits: 0,
    connectionOptions: [],
    ended: 0,
    failOn: undefined,
    results: [],
    rollbacks: 0,
  },
  mssql: {
    began: 0,
    calls: [],
    closed: 0,
    commits: 0,
    connected: 0,
    failOn: undefined,
    poolOptions: [],
    results: [],
    rollbacks: 0,
    useDefaultExport: true,
  },
  oracle: {
    calls: [],
    closed: 0,
    commits: 0,
    connectionOptions: [],
    failures: {},
    initAvailable: true,
    initOptions: [],
    results: [],
    rollbacks: 0,
    useDefaultExport: true,
  },
}));

vi.mock('pg', () => ({
  Client: class {
    constructor(options: { connectionString: string }) {
      state.pg.connectionStrings.push(options.connectionString);
    }

    async connect(): Promise<void> {
      state.pg.connected += 1;
    }

    async end(): Promise<void> {
      state.pg.ended += 1;
    }

    async query(config: string | { text: string; rowMode?: string }): Promise<PgResult> {
      state.pg.calls.push(config);
      const sql = typeof config === 'string' ? config : config.text;
      if (state.pg.failOn && sql.includes(state.pg.failOn)) {
        throw new Error(`pg failed: ${state.pg.failOn}`);
      }
      return typeof config === 'string'
        ? { fields: [], rows: [] }
        : (state.pg.results.shift() ?? { fields: [], rows: [] });
    }
  },
  types: {
    setTypeParser: (oid: number, parser: (value: string) => string): void => {
      state.pg.parserOids.push(oid);
      parser('value');
    },
  },
}));

vi.mock('mysql2/promise', () => ({
  createConnection: async (options: {
    uri: string;
    rowsAsArray?: boolean;
    dateStrings?: boolean;
  }) => {
    state.mysql.connectionOptions.push(options);
    return {
      beginTransaction: async (): Promise<void> => {
        state.mysql.began += 1;
      },
      commit: async (): Promise<void> => {
        state.mysql.commits += 1;
      },
      rollback: async (): Promise<void> => {
        state.mysql.rollbacks += 1;
      },
      end: async (): Promise<void> => {
        state.mysql.ended += 1;
      },
      query: async (
        config: string | { sql: string; rowsAsArray?: boolean; dateStrings?: boolean },
      ) => {
        state.mysql.calls.push(config);
        const sql = typeof config === 'string' ? config : config.sql;
        if (state.mysql.failOn && sql.includes(state.mysql.failOn)) {
          throw new Error(`mysql failed: ${state.mysql.failOn}`);
        }
        if (typeof config === 'string') {
          return [[], []] as const;
        }
        const result = state.mysql.results.shift() ?? { fields: [], rows: [] };
        return [result.rows, result.fields] as const;
      },
    };
  },
}));

vi.mock('mssql', () => {
  class FakeRequest {
    arrayRowMode = false;

    async query(sql: string): Promise<MssqlResult> {
      state.mssql.calls.push(sql);
      if (state.mssql.failOn && sql.includes(state.mssql.failOn)) {
        throw new Error(`mssql failed: ${state.mssql.failOn}`);
      }
      return /^SELECT\b/i.test(sql) ? (state.mssql.results.shift() ?? {}) : {};
    }
  }

  class FakeTransaction {
    async begin(): Promise<void> {
      state.mssql.began += 1;
    }

    async commit(): Promise<void> {
      state.mssql.commits += 1;
    }

    async rollback(): Promise<void> {
      state.mssql.rollbacks += 1;
    }

    request(): FakeRequest {
      return new FakeRequest();
    }
  }

  const driver = {
    ConnectionPool: class {
      constructor(options: unknown) {
        state.mssql.poolOptions.push(options);
      }

      async connect(): Promise<this> {
        state.mssql.connected += 1;
        return this;
      }

      async close(): Promise<void> {
        state.mssql.closed += 1;
      }

      request(): FakeRequest {
        return new FakeRequest();
      }

      transaction(): FakeTransaction {
        return new FakeTransaction();
      }
    },
  };
  return {
    ConnectionPool: driver.ConnectionPool,
    get default(): typeof driver | undefined {
      return state.mssql.useDefaultExport ? driver : undefined;
    },
  };
});

vi.mock('oracledb', () => {
  const driver = {
    OUT_FORMAT_ARRAY: 7,
    getConnection: async (options: { user?: string; password?: string; connectString: string }) => {
      state.oracle.connectionOptions.push(options);
      return {
        execute: async (
          sql: string,
          binds?: unknown[],
          options?: unknown,
        ): Promise<OracleResult> => {
          state.oracle.calls.push({ binds, options, sql });
          const failure = state.oracle.failures[sql];
          if (failure) {
            throw new Error(failure);
          }
          return /^SELECT\b/i.test(sql) ? (state.oracle.results.shift() ?? {}) : {};
        },
        commit: async (): Promise<void> => {
          state.oracle.commits += 1;
        },
        rollback: async (): Promise<void> => {
          state.oracle.rollbacks += 1;
        },
        close: async (): Promise<void> => {
          state.oracle.closed += 1;
        },
      };
    },
    get initOracleClient(): ((options?: Record<string, unknown>) => void) | undefined {
      if (!state.oracle.initAvailable) {
        return undefined;
      }
      return (options?: Record<string, unknown>): void => {
        state.oracle.initOptions.push(options);
      };
    },
  };
  return {
    OUT_FORMAT_ARRAY: driver.OUT_FORMAT_ARRAY,
    getConnection: driver.getConnection,
    get initOracleClient(): ((options?: Record<string, unknown>) => void) | undefined {
      return driver.initOracleClient;
    },
    get default(): typeof driver | undefined {
      return state.oracle.useDefaultExport ? driver : undefined;
    },
  };
});

import {
  executeExternalSqlQuery,
  executeExternalSqlStatements,
  executeExternalSqlWorkflow,
  externalSqlBackendName,
  externalSqlCellText,
  stringifyExternalSqlRows,
} from '@adapters/sql/backends';

beforeEach(() => {
  resetState();
});

describe('external SQL backend selection and cell serialization', () => {
  it('recognizes SQLAlchemy driver URLs without treating SQLite as external', () => {
    expect([
      externalSqlBackendName(undefined),
      externalSqlBackendName('postgres://localhost/db'),
      externalSqlBackendName('postgresql+psycopg://localhost/db'),
      externalSqlBackendName('mysql+pymysql://localhost/db'),
      externalSqlBackendName('mssql+pyodbc://localhost/db'),
      externalSqlBackendName('oracle+oracledb://localhost/db'),
      externalSqlBackendName('sqlite:///:memory:'),
    ]).toEqual([undefined, 'postgresql', 'postgresql', 'mysql', 'mssql', 'oracle', undefined]);
  });

  it('serializes null, date, buffer, boolean, bigint, and quoted cells', () => {
    const date = new Date('2024-01-02T03:04:05.678Z');
    expect([
      externalSqlCellText(null, 'NULL'),
      externalSqlCellText(date),
      externalSqlCellText(Buffer.from('bytes')),
      externalSqlCellText(true),
      externalSqlCellText(false),
      externalSqlCellText(9n),
    ]).toEqual(['NULL', '2024-01-02 03:04:05', 'bytes', 'True', 'False', '9']);
    expect(
      stringifyExternalSqlRows(
        {
          headers: ['value', 'missing'],
          rows: [
            ['a,b', null],
            [false, Buffer.from('x')],
          ],
        },
        'NULL',
      ),
    ).toBe('value,missing\n"a,b",NULL\nFalse,x\n');
  });
});

describe('executeExternalSqlStatements', () => {
  it('commits PostgreSQL statements, normalizes driver URL, and closes client', async () => {
    await executeExternalSqlStatements('postgresql+psycopg://localhost/db', [
      'CREATE TABLE t (id int)',
      'INSERT INTO t VALUES (1)',
    ]);

    expect(state.pg.calls).toEqual([
      'BEGIN',
      'CREATE TABLE t (id int)',
      'INSERT INTO t VALUES (1)',
      'COMMIT',
    ]);
    expect(state.pg.connectionStrings).toEqual(['postgresql://localhost/db']);
    expect(state.pg.parserOids).toEqual([1082, 1083, 1114, 1184, 1266]);
    expect({ connected: state.pg.connected, ended: state.pg.ended }).toEqual({
      connected: 1,
      ended: 1,
    });
  });

  it('commits MySQL statements with array/date options and closes connection', async () => {
    await executeExternalSqlStatements('mysql+pymysql://localhost/db', ['CREATE TABLE t (id int)']);

    expect(state.mysql.calls).toEqual(['CREATE TABLE t (id int)']);
    expect(state.mysql.connectionOptions).toEqual([
      { uri: 'mysql://localhost/db', dateStrings: true, rowsAsArray: true },
    ]);
    expect({
      began: state.mysql.began,
      commits: state.mysql.commits,
      ended: state.mysql.ended,
    }).toEqual({
      began: 1,
      commits: 1,
      ended: 1,
    });
  });

  it('commits MSSQL statements and translates CREATE TABLE IF NOT EXISTS', async () => {
    await executeExternalSqlStatements('mssql://localhost/db', [
      "CREATE TABLE IF NOT EXISTS [a'b] (id int)",
      "INSERT INTO [a'b] VALUES (1)",
    ]);

    expect(state.mssql.calls).toEqual([
      "IF OBJECT_ID(N'[a''b]', N'U') IS NULL\nBEGIN\nCREATE TABLE [a'b] (id int)\nEND;",
      "INSERT INTO [a'b] VALUES (1)",
    ]);
    expect({
      began: state.mssql.began,
      commits: state.mssql.commits,
      closed: state.mssql.closed,
    }).toEqual({
      began: 1,
      commits: 1,
      closed: 1,
    });
  });

  it('commits Oracle statements and translates portable DROP/CREATE syntax', async () => {
    await executeExternalSqlStatements('oracle://localhost/XEPDB1', [
      'DROP TABLE IF EXISTS old_table;',
      'CREATE TABLE IF NOT EXISTS new_table (name VARCHAR);',
      "INSERT INTO new_table VALUES ('x')",
    ]);

    expect(state.oracle.calls.map(({ sql }) => sql)).toEqual([
      'DROP TABLE old_table PURGE',
      'CREATE TABLE new_table (name VARCHAR2(4000))',
      "INSERT INTO new_table VALUES ('x')",
    ]);
    expect({ commits: state.oracle.commits, closed: state.oracle.closed }).toEqual({
      commits: 1,
      closed: 1,
    });
  });

  it('ignores Oracle missing-table and existing-table compatibility errors', async () => {
    state.oracle.failures['DROP TABLE old_table PURGE'] = 'ORA-00942: table or view does not exist';
    state.oracle.failures['CREATE TABLE new_table (id int)'] = 'ORA-00955: name is already used';

    await executeExternalSqlStatements('oracle://localhost/XEPDB1', [
      'DROP TABLE IF EXISTS old_table',
      'CREATE TABLE IF NOT EXISTS new_table (id int)',
    ]);

    expect(state.oracle.commits).toBe(1);
    expect(state.oracle.rollbacks).toBe(0);
    expect(state.oracle.closed).toBe(1);
  });

  it.each(['postgresql', 'mysql', 'mssql', 'oracle'] as const)(
    'rolls back and cleans up failed %s statements',
    async (backend) => {
      setFailure(backend, 'FAIL');

      await expect(
        executeExternalSqlStatements(`${backend}://localhost/db`, ['FAIL']),
      ).rejects.toThrow(`${backend === 'postgresql' ? 'pg' : backend} failed: FAIL`);

      expect(rollbackCount(backend)).toBe(1);
      expect(cleanupCount(backend)).toBe(1);
    },
  );

  it('redacts credentials from unsupported statement connection strings', async () => {
    await expect(
      executeExternalSqlStatements(
        'duckdb://analyst:supersecret@db.example:4321/example?mode=readonly',
        [],
      ),
    ).rejects.toThrow(
      'Unsupported SQLAlchemy connection string: duckdb://db.example:4321/example?mode=readonly',
    );
  });
});

describe('executeExternalSqlQuery', () => {
  it('returns PostgreSQL rows and always ends client', async () => {
    state.pg.results.push({ fields: [{ name: 'id' }], rows: [[1]] });

    await expect(executeExternalSqlQuery('postgresql://localhost/db', 'SELECT 1')).resolves.toEqual(
      {
        headers: ['id'],
        rows: [[1]],
      },
    );
    expect(state.pg.calls.at(-1)).toEqual({ text: 'SELECT 1', rowMode: 'array' });
    expect(state.pg.ended).toBe(1);
  });

  it('returns MySQL rows and treats a non-array driver payload as empty', async () => {
    state.mysql.results.push(
      { fields: [{ name: 'id' }], rows: [[2]] },
      { fields: [{ name: 'id' }], rows: { id: 2 } },
    );

    await expect(executeExternalSqlQuery('mysql://localhost/db', 'SELECT 2')).resolves.toEqual({
      headers: ['id'],
      rows: [[2]],
    });
    await expect(executeExternalSqlQuery('mysql://localhost/db', 'SELECT 2')).resolves.toEqual({
      headers: ['id'],
      rows: [],
    });
    expect(state.mysql.calls[0]).toEqual({ sql: 'SELECT 2', rowsAsArray: true, dateStrings: true });
    expect(state.mysql.ended).toBe(2);
  });

  it('sorts MSSQL object columns and converts Date columns to ISO dates', async () => {
    const recordset = [[new Date('2024-01-02T03:04:05.000Z'), true]] as MssqlRecordset;
    recordset.columns = {
      flag: { index: 1, name: 'flag', type: { name: 'Bit' } },
      day: { index: 0, name: 'day', type: { name: 'Date' } },
    };
    state.mssql.results.push({ recordset });

    await expect(executeExternalSqlQuery('mssql://localhost/db', 'SELECT values')).resolves.toEqual(
      {
        headers: ['day', 'flag'],
        rows: [['2024-01-02', true]],
      },
    );
    expect(state.mssql.closed).toBe(1);
  });

  it('supports MSSQL array columns and function-style Date metadata', async () => {
    const dateType = (): void => {};
    Object.defineProperty(dateType, 'name', { value: 'Date' });
    const recordset = [[new Date('2024-05-06T00:00:00.000Z')]] as MssqlRecordset;
    recordset.columns = [{ name: 'day', type: dateType }];
    state.mssql.results.push({ recordset });

    await expect(executeExternalSqlQuery('mssql://localhost/db', 'SELECT day')).resolves.toEqual({
      headers: ['day'],
      rows: [['2024-05-06']],
    });
  });

  it('normalizes Oracle headers, strips semicolons, and converts local dates', async () => {
    const localDate = new Date(2024, 0, 2, 3, 4, 5);
    state.oracle.results.push({
      metaData: [{ name: 'CREATED_AT' }, { name: 'MixedCase' }, { name: 'FLAG' }],
      rows: [[localDate, Buffer.from('x'), true], { not: 'an array' }],
    });

    await expect(
      executeExternalSqlQuery('oracle://localhost/XEPDB1', 'SELECT values;;;  '),
    ).resolves.toEqual({
      headers: ['created_at', 'MixedCase', 'flag'],
      rows: [['2024-01-02 03:04:05', Buffer.from('x'), true], []],
    });
    expect(state.oracle.calls[0]).toEqual({
      binds: [],
      options: { outFormat: 7 },
      sql: 'SELECT values',
    });
    expect(state.oracle.closed).toBe(1);
  });

  it('handles absent Oracle metadata and rows', async () => {
    state.oracle.results.push({}, { metaData: [{ name: 'VALUE' }] });

    await expect(
      executeExternalSqlQuery('oracle://localhost/XEPDB1', 'SELECT no_metadata'),
    ).resolves.toBeUndefined();
    await expect(
      executeExternalSqlQuery('oracle://localhost/XEPDB1', 'SELECT no_rows'),
    ).resolves.toEqual({
      headers: ['value'],
      rows: [],
    });
  });

  it.each(['postgresql', 'mysql', 'mssql', 'oracle'] as const)(
    'returns undefined for empty %s query metadata and still cleans up',
    async (backend) => {
      queueEmptyResult(backend);

      await expect(
        executeExternalSqlQuery(`${backend}://localhost/db`, 'SELECT empty'),
      ).resolves.toBeUndefined();

      expect(cleanupCount(backend)).toBe(1);
    },
  );

  it('maps MSSQL URL credentials, database, port, and explicit TLS opt-outs', async () => {
    queueEmptyResult('mssql');

    await executeExternalSqlQuery(
      'mssql://user%20name:p%40ss@db.example:1433/my%20db?encrypt=FALSE&TrustServerCertificate=TRUE',
      'SELECT empty',
    );

    expect(state.mssql.poolOptions[0]).toEqual({
      user: 'user name',
      password: 'p@ss',
      server: 'db.example',
      port: 1433,
      database: 'my db',
      arrayRowMode: true,
      options: { encrypt: false, trustServerCertificate: true },
    });
  });

  it('uses secure MSSQL TLS defaults when URL options are absent', async () => {
    queueEmptyResult('mssql');

    await executeExternalSqlQuery('mssql://localhost', 'SELECT empty');

    expect(state.mssql.poolOptions).toEqual([
      expect.objectContaining({
        database: undefined,
        port: undefined,
        options: { encrypt: true, trustServerCertificate: false },
      }),
    ]);
  });

  it.each([
    ['encrypt', 'maybe'],
    ['encrypt', 'yes'],
    ['trustServerCertificate', '1'],
    ['TrustServerCertificate', ''],
  ])('rejects invalid MSSQL URL boolean %s=%s before connecting', async (name, value) => {
    await expect(
      executeExternalSqlQuery(`mssql://localhost?${name}=${value}`, 'SELECT empty'),
    ).rejects.toThrow(`Invalid MSSQL URL option '${name}=${value}'. Expected 'true' or 'false'.`);

    expect(state.mssql.poolOptions).toEqual([]);
  });

  it('rejects repeated MSSQL URL booleans before connecting', async () => {
    await expect(
      executeExternalSqlQuery('mssql://localhost?encrypt=false&encrypt=true', 'SELECT empty'),
    ).rejects.toThrow("MSSQL URL option 'encrypt' must be provided once.");

    expect(state.mssql.poolOptions).toEqual([]);
  });

  it('supports MSSQL columns without driver indexes', async () => {
    const recordset = [[1, 2]] as MssqlRecordset;
    recordset.columns = {
      first: { name: 'first' },
      second: { name: 'second' },
    };
    state.mssql.results.push({ recordset });

    await expect(executeExternalSqlQuery('mssql://localhost/db', 'SELECT values')).resolves.toEqual(
      {
        headers: ['first', 'second'],
        rows: [[1, 2]],
      },
    );
  });

  it('maps Oracle URL and thick-mode options into native driver config', async () => {
    queueEmptyResult('oracle');

    await executeExternalSqlQuery(
      'oracle://user%20name:p%40ss@db.example:1521/path?service_name=service',
      'SELECT empty',
      { thickMode: { lib_dir: '/opt/oracle', driver_name: 'simple-csv-tools' } },
    );

    expect(state.oracle.connectionOptions).toEqual([
      { user: 'user name', password: 'p@ss', connectString: 'db.example:1521/service' },
    ]);
    expect(state.oracle.initOptions).toEqual([
      { libDir: '/opt/oracle', driverName: 'simple-csv-tools' },
    ]);
  });

  it('initializes Oracle default thick mode without options', async () => {
    queueEmptyResult('oracle');

    await executeExternalSqlQuery('oracle://localhost/XEPDB1', 'SELECT empty', { thickMode: true });

    expect(state.oracle.initOptions).toEqual([undefined]);
  });

  it('supports named-only MSSQL and Oracle driver modules', async () => {
    state.mssql.useDefaultExport = false;
    queueEmptyResult('mssql');
    await executeExternalSqlQuery('mssql://localhost/db', 'SELECT empty');

    state.oracle.useDefaultExport = false;
    queueEmptyResult('oracle');
    await executeExternalSqlQuery('oracle://localhost', 'SELECT empty');

    expect(state.mssql.closed).toBe(1);
    expect(state.oracle.connectionOptions).toEqual([
      { user: '', password: '', connectString: 'localhost' },
    ]);
    expect(state.oracle.closed).toBe(1);
  });

  it('rejects Oracle thick mode when native client initialization is unavailable', async () => {
    state.oracle.initAvailable = false;

    await expect(
      executeExternalSqlQuery('oracle://localhost/XEPDB1', 'SELECT empty', { thickMode: true }),
    ).rejects.toThrow('Oracle thick mode is unavailable in the installed native driver.');
    expect(state.oracle.connectionOptions).toEqual([]);
  });

  it('redacts credentials from unsupported query connection strings', async () => {
    await expect(
      executeExternalSqlQuery(
        'duckdb://analyst:supersecret@db.example:4321/example?mode=readonly',
        'SELECT 1',
      ),
    ).rejects.toThrow(
      'Unsupported SQLAlchemy connection string: duckdb://db.example:4321/example?mode=readonly',
    );
  });
});

describe('executeExternalSqlWorkflow', () => {
  it.each(['postgresql', 'mysql', 'mssql', 'oracle'] as const)(
    'returns last %s result after empty intermediate metadata and commits',
    async (backend) => {
      queueWorkflowResults(backend);

      const result = await executeExternalSqlWorkflow(
        `${backend}://localhost/db`,
        ['CREATE TABLE t (id int)'],
        ['SELECT first', 'SELECT empty', 'SELECT last'],
      );

      expect(result).toEqual({ headers: ['value'], rows: [[2]] });
      expect(commitCount(backend)).toBe(1);
      expect(cleanupCount(backend)).toBe(1);
    },
  );

  it.each(['postgresql', 'mysql', 'mssql', 'oracle'] as const)(
    'rolls back and cleans up failed %s workflows',
    async (backend) => {
      setFailure(backend, 'FAIL');

      await expect(
        executeExternalSqlWorkflow(`${backend}://localhost/db`, ['FAIL'], ['SELECT value']),
      ).rejects.toThrow();

      expect(rollbackCount(backend)).toBe(1);
      expect(cleanupCount(backend)).toBe(1);
    },
  );

  it('redacts credentials from unsupported workflow connection strings', async () => {
    await expect(
      executeExternalSqlWorkflow(
        'duckdb://analyst:supersecret@db.example:4321/example?mode=readonly',
        [],
        [],
      ),
    ).rejects.toThrow(
      'Unsupported SQLAlchemy connection string: duckdb://db.example:4321/example?mode=readonly',
    );
  });

  it('normalizes non-array MySQL workflow rows to an empty row set', async () => {
    state.mysql.results.push({ fields: [{ name: 'value' }], rows: { value: 1 } });

    await expect(
      executeExternalSqlWorkflow('mysql://localhost/db', [], ['SELECT value']),
    ).resolves.toEqual({
      headers: ['value'],
      rows: [],
    });
  });

  it('handles missing Oracle workflow metadata, rows, and non-array rows', async () => {
    state.oracle.results.push(
      {},
      { metaData: [{ name: 'VALUE' }] },
      { metaData: [{ name: 'VALUE' }], rows: [{ value: 2 }] },
    );

    await expect(
      executeExternalSqlWorkflow(
        'oracle://localhost/db',
        [],
        ['SELECT no_metadata', 'SELECT no_rows', 'SELECT object_row'],
      ),
    ).resolves.toEqual({ headers: ['value'], rows: [[]] });
  });

  it('propagates unexpected Oracle DROP compatibility errors', async () => {
    state.oracle.failures['DROP TABLE old_table PURGE'] = 'ORA-01031: insufficient privileges';

    await expect(
      executeExternalSqlStatements('oracle://localhost/db', ['DROP TABLE IF EXISTS old_table']),
    ).rejects.toThrow('ORA-01031: insufficient privileges');
    expect(state.oracle.rollbacks).toBe(1);
    expect(state.oracle.closed).toBe(1);
  });
});

const resetState = (): void => {
  state.pg.calls = [];
  state.pg.connectionStrings = [];
  state.pg.connected = 0;
  state.pg.ended = 0;
  state.pg.failOn = undefined;
  state.pg.parserOids = [];
  state.pg.results = [];

  state.mysql.began = 0;
  state.mysql.calls = [];
  state.mysql.commits = 0;
  state.mysql.connectionOptions = [];
  state.mysql.ended = 0;
  state.mysql.failOn = undefined;
  state.mysql.results = [];
  state.mysql.rollbacks = 0;

  state.mssql.began = 0;
  state.mssql.calls = [];
  state.mssql.closed = 0;
  state.mssql.commits = 0;
  state.mssql.connected = 0;
  state.mssql.failOn = undefined;
  state.mssql.poolOptions = [];
  state.mssql.results = [];
  state.mssql.rollbacks = 0;
  state.mssql.useDefaultExport = true;

  state.oracle.calls = [];
  state.oracle.closed = 0;
  state.oracle.commits = 0;
  state.oracle.connectionOptions = [];
  state.oracle.failures = {};
  state.oracle.initAvailable = true;
  state.oracle.initOptions = [];
  state.oracle.results = [];
  state.oracle.rollbacks = 0;
  state.oracle.useDefaultExport = true;
};

const setFailure = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle', marker: string): void => {
  if (backend === 'postgresql') state.pg.failOn = marker;
  if (backend === 'mysql') state.mysql.failOn = marker;
  if (backend === 'mssql') state.mssql.failOn = marker;
  if (backend === 'oracle') state.oracle.failures[marker] = `oracle failed: ${marker}`;
};

const queueEmptyResult = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle'): void => {
  if (backend === 'postgresql') state.pg.results.push({ fields: [], rows: [] });
  if (backend === 'mysql') state.mysql.results.push({ fields: [], rows: [] });
  if (backend === 'mssql') state.mssql.results.push({});
  if (backend === 'oracle') state.oracle.results.push({ metaData: [], rows: [] });
};

const queueWorkflowResults = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle'): void => {
  if (backend === 'postgresql') {
    state.pg.results.push(
      { fields: [{ name: 'value' }], rows: [[1]] },
      { fields: [], rows: [] },
      { fields: [{ name: 'value' }], rows: [[2]] },
    );
  }
  if (backend === 'mysql') {
    state.mysql.results.push(
      { fields: [{ name: 'value' }], rows: [[1]] },
      { fields: [], rows: [] },
      { fields: [{ name: 'value' }], rows: [[2]] },
    );
  }
  if (backend === 'mssql') {
    state.mssql.results.push(
      { recordset: mssqlRecordset([[1]], [{ name: 'value' }]) },
      {},
      { recordset: mssqlRecordset([[2]], [{ name: 'value' }]) },
    );
  }
  if (backend === 'oracle') {
    state.oracle.results.push(
      { metaData: [{ name: 'VALUE' }], rows: [[1]] },
      { metaData: [], rows: [] },
      { metaData: [{ name: 'VALUE' }], rows: [[2]] },
    );
  }
};

const mssqlRecordset = (rows: unknown[][], columns: MssqlColumn[]): MssqlRecordset => {
  const recordset = rows as MssqlRecordset;
  recordset.columns = columns;
  return recordset;
};

const commitCount = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle'): number => {
  if (backend === 'postgresql') return state.pg.calls.filter((call) => call === 'COMMIT').length;
  if (backend === 'mysql') return state.mysql.commits;
  if (backend === 'mssql') return state.mssql.commits;
  return state.oracle.commits;
};

const rollbackCount = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle'): number => {
  if (backend === 'postgresql') return state.pg.calls.filter((call) => call === 'ROLLBACK').length;
  if (backend === 'mysql') return state.mysql.rollbacks;
  if (backend === 'mssql') return state.mssql.rollbacks;
  return state.oracle.rollbacks;
};

const cleanupCount = (backend: 'postgresql' | 'mysql' | 'mssql' | 'oracle'): number => {
  if (backend === 'postgresql') return state.pg.ended;
  if (backend === 'mysql') return state.mysql.ended;
  if (backend === 'mssql') return state.mssql.closed;
  return state.oracle.closed;
};
