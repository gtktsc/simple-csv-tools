import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ImportConfiguration } from '@csv-types/csvsql-script';

const loadNodeSqlite = vi.fn();

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@adapters/sql/sqlite');
  loadNodeSqlite.mockReset();
});

const configuration: ImportConfiguration = {
  args: { _: [], sqlDelimiter: ';', minColLen: 1, colLenMultiplier: 1 },
  metadataHeaders: [],
  sources: [],
  tableName: 'lines',
};

const schemaOptions = {
  argv: [],
  active: false,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail' as const,
  allowInvalid: false,
};

describe('csvsql workflow database initialization errors', () => {
  it('rejects unavailable SQLite and closes a database after setup failure', async () => {
    vi.doMock('@adapters/sql/sqlite', () => ({ loadNodeSqlite }));
    let { importWorkflowDatabase } = await import('@cli/commands/csvsql-script/configuration');
    await expect(
      importWorkflowDatabase(
        ':memory:',
        configuration,
        schemaOptions,
        { cwd: '/tmp', env: {} },
        {
          read: 0,
          accepted: 0,
          rejected: 0,
        },
      ),
    ).rejects.toThrow('local SQLite is unavailable');

    vi.resetModules();
    const close = vi.fn();
    const failure = new Error('database setup failed');
    class DatabaseSyncMock {
      aggregate(): void {}
      close = close;
      exec(): never {
        throw failure;
      }
      function(): void {}
      prepare(): never {
        throw new Error('prepare should not be reached');
      }
    }
    loadNodeSqlite.mockResolvedValue({ DatabaseSync: DatabaseSyncMock });
    vi.doMock('@adapters/sql/sqlite', () => ({ loadNodeSqlite }));
    ({ importWorkflowDatabase } = await import('@cli/commands/csvsql-script/configuration'));

    await expect(
      importWorkflowDatabase(
        ':memory:',
        configuration,
        schemaOptions,
        { cwd: '/tmp', env: {} },
        {
          read: 0,
          accepted: 0,
          rejected: 0,
        },
      ),
    ).rejects.toBe(failure);
    expect(close).toHaveBeenCalledOnce();
  });
});
