import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  applySchemaToSqlTable,
  createSchemaSqlState,
  finishSchemaSqlResult,
  InvalidSchemaSqlRecordError,
  loadSqlManifestInput,
  recordSummary,
  requiredManifestValue,
} from '@cli/commands/csvsql/schema';
import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import type { CliContext, CliResult } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type { SchemaSqlState } from '@csv-types/csvsql';
import type { InputManifest } from '@services/input-manifest';
import type { InputSchema } from '@services/schema/input-schema';

import { fixturePath } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvsql-schema-domain-'));
  directories.push(path);
  return path;
};

const options = (overrides: Partial<SchemaCommandOptions> = {}): SchemaCommandOptions => ({
  argv: [],
  active: true,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail',
  allowInvalid: false,
  ...overrides,
});

const context = (cwd: string, output?: string): CliContext => ({
  cwd,
  env: {},
  outputOptions: output ? { output, force: true, mkdir: true } : undefined,
});

const args = (overrides: Partial<CsvsqlArgs> = {}): CsvsqlArgs =>
  ({ snifflimit: 0, ...overrides }) as CsvsqlArgs;

const manualState = (
  schema: InputSchema | undefined,
  overrides: Partial<SchemaCommandOptions> = {},
): SchemaSqlState => ({
  options: options(overrides),
  schema,
  counters: { read: 0, accepted: 0, rejected: 0 },
  metadataHeaders: [],
  rowOrigins: new Map(),
});

describe('csvsql schema state', () => {
  it('creates inactive, loaded-schema, and reject-writer states', async () => {
    const cwd = await directory();
    const inactive = await createSchemaSqlState(options({ active: false }), context(cwd));
    expect(inactive.schema).toBeUndefined();
    expect(inactive.rejectWriter).toBeUndefined();

    const loaded = await createSchemaSqlState(
      options({ schema: fixturePath('sql-types.schema.json') }),
      context(cwd),
    );
    expect(loaded.schema?.get('amount')).toMatchObject({ type: 'decimal', scale: 2 });

    const collecting = await createSchemaSqlState(
      options({ onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      context(cwd),
    );
    expect(collecting.rejectWriter).toBeDefined();
    await collecting.rejectWriter?.discard();
  });

  it('rejects a rejects path that aliases main output', async () => {
    const cwd = await directory();
    await expect(
      createSchemaSqlState(
        options({ onInvalid: 'collect', rejects: 'same.jsonl' }),
        context(cwd, 'same.jsonl'),
      ),
    ).rejects.toThrow('--rejects path must differ from --output');
  });

  it('finishes success, failure, rejection, and allow-invalid outcomes', async () => {
    const cwd = await directory();
    const passthrough: CliResult = { exitCode: 0, stdout: 'ok', stderr: 'warning\n' };
    const success = manualState(undefined);
    expect(await finishSchemaSqlResult(passthrough, success)).toEqual({
      exitCode: 0,
      stdout: 'ok',
      stderr: 'warning\nrecords: read=0 accepted=0 rejected=0\n',
    });

    for (const allowInvalid of [false, true]) {
      const state = manualState(undefined, { allowInvalid });
      state.counters.rejected = 1;
      expect((await finishSchemaSqlResult(passthrough, state)).exitCode).toBe(allowInvalid ? 0 : 3);
    }

    const rejected = await createSchemaSqlState(
      options({ onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      context(cwd),
    );
    const failed = await finishSchemaSqlResult(
      { exitCode: 1, stdout: '', stderr: 'failed\n' },
      rejected,
    );
    expect(failed.stderr).toContain('records: read=0 accepted=0 rejected=0');
    await expect(readFile(join(cwd, 'rejects.jsonl'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('publishes collected reject rows atomically', async () => {
    const cwd = await directory();
    const state = await createSchemaSqlState(
      options({
        schema: fixturePath('sql-types.schema.json'),
        onInvalid: 'collect',
        rejects: 'rejects.jsonl',
      }),
      context(cwd),
    );
    await applySchemaToSqlTable(
      { headers: ['id', 'month'], rows: [['', 'not-an-integer']] },
      'source.csv',
      args(),
      state,
    );
    const finished = await finishSchemaSqlResult({ exitCode: 0, stdout: '', stderr: '' }, state);
    expect(finished.exitCode).toBe(3);
    const reject = JSON.parse((await readFile(join(cwd, 'rejects.jsonl'), 'utf8')).trim()) as {
      source: string;
      line: number;
      issues: Array<{ column: string }>;
    };
    expect(reject).toMatchObject({ source: 'source.csv', line: 2 });
    expect(reject.issues.map(({ column }) => column)).toContain('month');
  });
});

describe('csvsql schema application', () => {
  it('applies default text and inferred schemas', async () => {
    const plain = manualState(undefined);
    const plainResult = await applySchemaToSqlTable(
      { headers: ['value'], rows: [['1']] },
      undefined,
      args(),
      plain,
    );
    expect(plainResult.columnTypes).toEqual(['text']);
    expect(plainResult.decimalScales.size).toBe(0);

    const inferred = manualState(undefined, { inferSchema: true });
    const inferredResult = await applySchemaToSqlTable(
      {
        headers: ['flag', 'number', 'duration', 'text'],
        rows: [['True', '2.5', '1:30', 'x']],
      },
      undefined,
      args(),
      inferred,
    );
    expect(inferredResult.columnTypes).toEqual(['boolean', 'number', 'text', 'text']);

    await expect(
      applySchemaToSqlTable(
        { headers: ['date'], rows: [['2024-01-01']] },
        undefined,
        args(),
        manualState(undefined, { inferSchema: true }),
      ),
    ).rejects.toThrow('date schema format is missing');
  });

  it('tracks exact decimal scales and rejects malformed schema state', async () => {
    const cwd = await directory();
    const state = await createSchemaSqlState(
      options({ schema: fixturePath('sql-types.schema.json') }),
      context(cwd),
    );
    const applied = await applySchemaToSqlTable(
      {
        headers: ['id', 'amount'],
        rows: [['01', '1.20']],
      },
      undefined,
      args(),
      state,
    );
    expect(applied.decimalScales).toEqual(new Map([[1, 2]]));

    const invalidSchema = new Map([
      ['amount', { type: 'decimal' as const, required: false }],
    ]) as InputSchema;
    await expect(
      applySchemaToSqlTable(
        { headers: ['amount'], rows: [['1']] },
        undefined,
        args(),
        manualState(invalidSchema),
      ),
    ).rejects.toThrow('decimal schema scale is missing');
  });

  it('fails, skips, and diagnoses row shape issues with source origins', async () => {
    const schema = new Map([['id', { type: 'integer' as const, required: true }]]) as InputSchema;
    const row = ['bad', 'extra'];
    const fail = manualState(schema, { onInvalid: 'fail' });
    await expect(
      applySchemaToSqlTable(
        { headers: ['id'], rows: [row] },
        'input.csv',
        args({ noHeaderRow: true, skipLines: 2 }),
        fail,
      ),
    ).rejects.toThrow(InvalidSchemaSqlRecordError);
    expect(fail.counters).toEqual({ read: 1, accepted: 0, rejected: 1 });

    const skip = manualState(schema, { onInvalid: 'skip' });
    skip.rowOrigins.set(row, {
      source: 'manifest-source.csv',
      line: 9,
      metadata: { batch: 'A' },
      issues: [{ column: 'batch', value: 'A', code: 'origin', message: 'origin issue' }],
    });
    const skipped = await applySchemaToSqlTable(
      { headers: ['id'], rows: [row] },
      undefined,
      args(),
      skip,
    );
    expect(skipped.table.rows).toEqual([]);

    const collectWithoutWriter = manualState(schema, { onInvalid: 'collect' });
    await expect(
      applySchemaToSqlTable(
        { headers: ['id'], rows: [['bad']] },
        undefined,
        args(),
        collectWithoutWriter,
      ),
    ).rejects.toThrow('collect mode requires a rejects writer');
  });
});

describe('csvsql manifest loading', () => {
  it('merges source headers, metadata, origins, and ragged-row issues', async () => {
    const cwd = await directory();
    await mkdir(join(cwd, 'data'));
    const first = join(cwd, 'data/first.csv');
    const second = join(cwd, 'data/second.csv');
    await writeFile(first, 'id,a\n1,A,extra\n');
    await writeFile(second, 'id,b\n2,B\n');
    const manifest: InputManifest = {
      path: join(cwd, 'manifest.csv'),
      metadataHeaders: ['batch'],
      sources: [
        { path: first, manifestLine: 2, metadata: { batch: 'one' } },
        { path: second, manifestLine: 3, metadata: { batch: 'two' } },
      ],
    };
    const state = manualState(undefined);
    const loaded = await loadSqlManifestInput(manifest, args(), context(cwd), state);

    expect(loaded.input).toBe('');
    expect(loaded.table.headers).toEqual(['batch', 'id', 'a', 'b']);
    expect(loaded.table.rows).toEqual([
      ['one', '1', 'A', ''],
      ['two', '2', '', 'B'],
    ]);
    expect(state.rowOrigins.get(loaded.table.rows[0])?.issues[0]?.code).toBe('extra_columns');
    expect(state.rowOrigins.get(loaded.table.rows[1])?.line).toBe(2);
  });

  it('formats summaries and required manifest values', () => {
    expect(recordSummary({ read: 3, accepted: 2, rejected: 1 })).toBe(
      'records: read=3 accepted=2 rejected=1\n',
    );
    expect(requiredManifestValue('value', '--inputs')).toBe('value');
    expect(() => requiredManifestValue(undefined, '--inputs')).toThrow('--inputs is required');
  });
});
