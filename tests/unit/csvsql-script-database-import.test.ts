import { describe, expect, it, vi } from 'vitest';

import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import { importWorkflowRows } from '@cli/commands/csvsql-script/database';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type {
  ImportConfiguration,
  OpenWorkflowInput,
  SqliteDatabaseCompat,
  WorkflowCounters,
} from '@csv-types/csvsql-script';
import type { ResolvedInputSchema } from '@services/schema/input-schema';

const args: CsvsqlArgs = { _: [], sqlDelimiter: ';', minColLen: 1, colLenMultiplier: 1 };

const options = (onInvalid: SchemaCommandOptions['onInvalid']): SchemaCommandOptions => ({
  argv: [],
  active: true,
  strictSchema: false,
  inferSchema: false,
  onInvalid,
  allowInvalid: false,
});

const input = (headers: string[], record: string[]): OpenWorkflowInput => ({
  path: 'input.csv',
  source: 'input.csv',
  metadata: {},
  headers,
  iterator: (async function* () {
    yield { record, line: 2 };
  })()[Symbol.asyncIterator](),
});

const database = () => {
  const executed: string[] = [];
  const run = vi.fn();
  const value: SqliteDatabaseCompat = {
    aggregate: () => undefined,
    close: () => undefined,
    exec: (sql) => executed.push(sql),
    function: () => undefined,
    prepare: () => ({ all: () => [], run }),
  };
  return { executed, run, value };
};

const configuration = (): ImportConfiguration => ({
  args,
  metadataHeaders: [],
  sources: [],
  tableName: 'lines',
});

const integerSchema: ResolvedInputSchema = {
  headers: ['id'],
  columns: [{ type: 'integer', required: true }],
};

describe('csvsql workflow row import failures', () => {
  it('requires a rejects writer in collect mode and rolls back', async () => {
    const db = database();
    const counters: WorkflowCounters = { read: 0, accepted: 0, rejected: 0 };

    await expect(
      importWorkflowRows(
        db.value,
        'lines',
        [input(['id'], ['bad'])],
        integerSchema,
        ['id'],
        configuration(),
        options('collect'),
        counters,
      ),
    ).rejects.toThrow('collect mode requires a rejects writer');
    expect(db.executed).toEqual(['BEGIN', 'ROLLBACK']);
    expect(counters).toEqual({ read: 1, accepted: 0, rejected: 1 });
  });

  it('reports the source line for fail mode and rolls back', async () => {
    const db = database();

    await expect(
      importWorkflowRows(
        db.value,
        'lines',
        [input(['id'], ['bad'])],
        integerSchema,
        ['id'],
        configuration(),
        options('fail'),
        { read: 0, accepted: 0, rejected: 0 },
      ),
    ).rejects.toThrow('input.csv:2: invalid record: id: invalid signed 64-bit integer');
    expect(db.executed).toEqual(['BEGIN', 'ROLLBACK']);
  });

  it('rejects inconsistent resolved schemas before binding', async () => {
    const db = database();
    const inconsistent: ResolvedInputSchema = {
      headers: [],
      columns: [{ type: 'text', required: false }],
    };

    await expect(
      importWorkflowRows(
        db.value,
        'lines',
        [input([], [])],
        inconsistent,
        [],
        configuration(),
        options('fail'),
        { read: 0, accepted: 0, rejected: 0 },
      ),
    ).rejects.toThrow('resolved schema is inconsistent');
    expect(db.executed).toEqual(['BEGIN', 'ROLLBACK']);
  });
});
