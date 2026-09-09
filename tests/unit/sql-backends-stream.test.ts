import { describe, expect, it, vi } from 'vitest';

import { type ExternalSqlQueryEvent, streamExternalSqlQuery } from '@adapters/sql/backends';
import { sql2csvStream } from '@cli/commands/sql2csv';
import { collectCliStreamResult } from '@cli/run';

const state = vi.hoisted(() => ({
  mysqlEnded: false,
  mysqlSignal: 'fields',
  oracleClosed: false,
  oracleMode: 'regular',
  oracleResultClosed: false,
  oracleUseDefaultExport: true,
  pgBeginFails: false,
  pgEnded: false,
  pgFetches: 0,
  pgRollbackFails: false,
  mssqlClosed: false,
  mssqlSignal: 'recordset',
  mssqlUseDefaultExport: true,
}));

vi.mock('pg', () => ({
  Client: class {
    async connect(): Promise<void> {}
    async end(): Promise<void> {
      state.pgEnded = true;
    }
    async query(
      config: string | { text: string },
    ): Promise<{ fields: Array<{ name: string }>; rows: unknown[] }> {
      const sql = typeof config === 'string' ? config : config.text;
      if (sql === 'BEGIN' && state.pgBeginFails) throw new Error('pg begin failed');
      if (sql === 'ROLLBACK' && state.pgRollbackFails) throw new Error('pg rollback failed');
      if (sql.startsWith('FETCH')) {
        state.pgFetches += 1;
        return state.pgFetches === 1
          ? { fields: [{ name: 'value' }, { name: 'missing' }], rows: [[1, null]] }
          : { fields: [{ name: 'value' }, { name: 'missing' }], rows: [] };
      }
      return { fields: [], rows: [] };
    }
  },
  types: { setTypeParser: vi.fn() },
}));

vi.mock('mysql2/promise', () => ({
  createConnection: async () => {
    return {
      connection: {
        query: () => {
          return {
            stream: () => {
              const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
              const stream = {
                once: (event: string, listener: (...args: unknown[]) => void) => {
                  listeners.set(event, [...(listeners.get(event) ?? []), listener]);
                  return stream;
                },
                async *[Symbol.asyncIterator]() {
                  yield [2, null];
                },
              };
              queueMicrotask(() => {
                if (state.mysqlSignal === 'fields') {
                  for (const listener of listeners.get('fields') ?? []) {
                    listener([{ name: 'value' }, { name: 'missing' }]);
                  }
                  for (const listener of listeners.get('end') ?? []) listener();
                } else if (state.mysqlSignal === 'end') {
                  for (const listener of listeners.get('end') ?? []) listener();
                } else {
                  for (const listener of listeners.get('error') ?? [])
                    listener(new Error('mysql stream failed'));
                }
              });
              return stream;
            },
          };
        },
      },
      end: async () => {
        state.mysqlEnded = true;
      },
    };
  },
}));

vi.mock('mssql', async () => {
  class FakeRequest {
    arrayRowMode = false;
    private readonly listeners = new Map<string, Array<(...args: unknown[]) => void>>();

    once(event: string, listener: (...args: unknown[]) => void): this {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
      return this;
    }

    toReadableStream(): AsyncIterable<unknown[]> {
      return {
        async *[Symbol.asyncIterator]() {
          yield [3, null];
        },
      };
    }

    async query(): Promise<Record<string, never>> {
      queueMicrotask(() => {
        if (state.mssqlSignal === 'recordset') {
          for (const listener of this.listeners.get('recordset') ?? []) {
            listener([
              { index: 0, name: 'value' },
              { index: 1, name: 'missing' },
            ]);
          }
          for (const listener of this.listeners.get('done') ?? []) listener();
        } else if (state.mssqlSignal === 'done') {
          for (const listener of this.listeners.get('done') ?? []) listener();
        } else {
          for (const listener of this.listeners.get('error') ?? [])
            listener(new Error('mssql stream failed'));
        }
      });
      return {};
    }
  }

  const driver = {
    ConnectionPool: class {
      async connect(): Promise<this> {
        return this;
      }
      request(): FakeRequest {
        return new FakeRequest();
      }
      async close(): Promise<void> {
        state.mssqlClosed = true;
      }
    },
  };
  return {
    ConnectionPool: driver.ConnectionPool,
    get default(): typeof driver | undefined {
      return state.mssqlUseDefaultExport ? driver : undefined;
    },
  };
});

vi.mock('oracledb', () => {
  const driver = {
    OUT_FORMAT_ARRAY: 1,
    getConnection: async () => {
      let call = 0;
      return {
        execute: async () => {
          if (state.oracleMode === 'missingMetadata') return {};
          return {
            metaData: [{ name: 'VALUE' }, { name: 'MISSING' }],
            resultSet: {
              close: async () => {
                state.oracleResultClosed = true;
              },
              getRows: async () => {
                call += 1;
                if (call !== 1) return [];
                return state.oracleMode === 'nonArrayRow' ? [{ value: 4 }] : [[4, null]];
              },
            },
          };
        },
        close: async () => {
          state.oracleClosed = true;
        },
      };
    },
  };
  return {
    OUT_FORMAT_ARRAY: driver.OUT_FORMAT_ARRAY,
    getConnection: driver.getConnection,
    get default(): typeof driver | undefined {
      return state.oracleUseDefaultExport ? driver : undefined;
    },
  };
});

const execution = { batchSize: 1, noParameters: true, streamResults: true };

describe('external SQL streaming adapters', () => {
  it.each([
    ['postgresql://localhost/db', 1],
    ['mysql://localhost/db', 2],
    ['mssql://localhost/db', 3],
    ['oracle://localhost/db', 4],
  ])('streams headers and rows for %s', async (url, value) => {
    resetCloseState(url);
    const events = await collect(streamExternalSqlQuery(url, 'SELECT 1 AS value', {}, execution));
    expect(events).toEqual([
      { kind: 'headers', headers: ['value', 'missing'] },
      { kind: 'row', row: [value, null] },
    ]);
    expect(resourceClosed(url)).toBe(true);
  });

  it('serializes external NULL cells like buffered sql2csv output', async () => {
    state.pgFetches = 0;
    const result = await collectCliStreamResult(
      sql2csvStream(
        [
          '--db',
          'postgresql://localhost/db',
          '--execution-option',
          'stream_results',
          'True',
          '--query',
          'SELECT 1 AS value, NULL AS missing',
        ],
        { cwd: process.cwd(), env: {} },
      ),
    );

    expect(result).toEqual({ exitCode: 0, stdout: 'value,missing\n1,\n', stderr: '' });
  });

  it('ends MySQL streams that finish before fields arrive', async () => {
    state.mysqlSignal = 'end';
    state.mysqlEnded = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('mysql://localhost/db', 'SELECT value', {}, execution)),
      ).resolves.toEqual([{ kind: 'row', row: [2, null] }]);
      expect(state.mysqlEnded).toBe(true);
    } finally {
      state.mysqlSignal = 'fields';
    }
  });

  it('propagates MySQL field errors and closes connection', async () => {
    state.mysqlSignal = 'error';
    state.mysqlEnded = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('mysql://localhost/db', 'SELECT value', {}, execution)),
      ).rejects.toThrow('mysql stream failed');
      expect(state.mysqlEnded).toBe(true);
    } finally {
      state.mysqlSignal = 'fields';
    }
  });

  it('streams MSSQL rows when query completes without recordset metadata', async () => {
    state.mssqlSignal = 'done';
    state.mssqlClosed = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('mssql://localhost/db', 'SELECT value', {}, execution)),
      ).resolves.toEqual([{ kind: 'row', row: [3, null] }]);
      expect(state.mssqlClosed).toBe(true);
    } finally {
      state.mssqlSignal = 'recordset';
    }
  });

  it('propagates MSSQL metadata errors and closes pool', async () => {
    state.mssqlSignal = 'error';
    state.mssqlClosed = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('mssql://localhost/db', 'SELECT value', {}, execution)),
      ).rejects.toThrow('mssql stream failed');
      expect(state.mssqlClosed).toBe(true);
    } finally {
      state.mssqlSignal = 'recordset';
    }
  });

  it('closes PostgreSQL client when BEGIN fails before transaction starts', async () => {
    state.pgBeginFails = true;
    state.pgEnded = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('postgresql://localhost/db', 'SELECT value', {}, execution)),
      ).rejects.toThrow('pg begin failed');
      expect(state.pgEnded).toBe(true);
    } finally {
      state.pgBeginFails = false;
    }
  });

  it('preserves PostgreSQL output when cleanup rollback fails', async () => {
    state.pgFetches = 0;
    state.pgRollbackFails = true;
    state.pgEnded = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('postgresql://localhost/db', 'SELECT value', {}, execution)),
      ).resolves.toEqual([
        { kind: 'headers', headers: ['value', 'missing'] },
        { kind: 'row', row: [1, null] },
      ]);
      expect(state.pgEnded).toBe(true);
    } finally {
      state.pgRollbackFails = false;
    }
  });

  it('handles Oracle results without metadata or a result set', async () => {
    state.oracleMode = 'missingMetadata';
    state.oracleClosed = false;
    try {
      await expect(
        collect(streamExternalSqlQuery('oracle://localhost/db', 'SELECT value', {}, execution)),
      ).resolves.toEqual([]);
      expect(state.oracleClosed).toBe(true);
    } finally {
      state.oracleMode = 'regular';
    }
  });

  it('normalizes non-array Oracle stream rows to empty rows', async () => {
    state.oracleMode = 'nonArrayRow';
    try {
      await expect(
        collect(streamExternalSqlQuery('oracle://localhost/db', 'SELECT value', {}, execution)),
      ).resolves.toEqual([
        { kind: 'headers', headers: ['value', 'missing'] },
        { kind: 'row', row: [] },
      ]);
    } finally {
      state.oracleMode = 'regular';
    }
  });

  it('supports named-only MSSQL and Oracle stream driver modules', async () => {
    state.mssqlUseDefaultExport = false;
    state.oracleUseDefaultExport = false;
    try {
      const [mssqlEvents, oracleEvents] = await Promise.all([
        collect(streamExternalSqlQuery('mssql://localhost/db', 'SELECT value', {}, execution)),
        collect(streamExternalSqlQuery('oracle://localhost/db', 'SELECT value', {}, execution)),
      ]);
      expect(mssqlEvents[0]).toEqual({ kind: 'headers', headers: ['value', 'missing'] });
      expect(oracleEvents[0]).toEqual({ kind: 'headers', headers: ['value', 'missing'] });
    } finally {
      state.mssqlUseDefaultExport = true;
      state.oracleUseDefaultExport = true;
    }
  });

  it('redacts credentials from unsupported external stream URLs', async () => {
    await expect(
      collect(
        streamExternalSqlQuery(
          'duckdb://analyst:supersecret@db.example:4321/example?mode=readonly',
          'SELECT 1',
          {},
          execution,
        ),
      ),
    ).rejects.toThrow(
      'Unsupported SQLAlchemy connection string: duckdb://db.example:4321/example?mode=readonly',
    );
  });
});

const collect = async (
  events: AsyncIterable<ExternalSqlQueryEvent>,
): Promise<ExternalSqlQueryEvent[]> => {
  const collected: ExternalSqlQueryEvent[] = [];
  for await (const event of events) collected.push(event);
  return collected;
};

const resetCloseState = (url: string): void => {
  if (url.startsWith('postgresql:')) {
    state.pgEnded = false;
    state.pgFetches = 0;
  }
  if (url.startsWith('mysql:')) state.mysqlEnded = false;
  if (url.startsWith('mssql:')) state.mssqlClosed = false;
  if (url.startsWith('oracle:')) {
    state.oracleClosed = false;
    state.oracleResultClosed = false;
  }
};

const resourceClosed = (url: string): boolean => {
  if (url.startsWith('postgresql:')) return state.pgEnded;
  if (url.startsWith('mysql:')) return state.mysqlEnded;
  if (url.startsWith('mssql:')) return state.mssqlClosed;
  return state.oracleClosed && state.oracleResultClosed;
};
