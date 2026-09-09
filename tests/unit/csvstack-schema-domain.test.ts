import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  loadSchemaStackInputs,
  logicalRecord,
  openSchemaStackInputs,
  schemaInputRows,
} from '@cli/commands/csvstack/schema-input';
import {
  deferred,
  hasGroupNameOption,
  inferredSchemaType,
  invalidExitCode,
  invalidRecordMessage,
  prepareRejectWriter,
  requiredStackManifestValue,
  rowShapeIssues,
  schemaStackErrors,
} from '@cli/commands/csvstack/validation';
import type { CliContext } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type { CsvstackArgs } from '@csv-types/csvstack';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvstack-schema-domain-'));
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

const collect = async (stream: AsyncIterable<string>): Promise<string> => {
  let text = '';
  for await (const chunk of stream) text += chunk;
  return text;
};

describe('csvstack schema validation helpers', () => {
  it('detects every group-name spelling', () => {
    expect(hasGroupNameOption([])).toBe(false);
    expect(hasGroupNameOption(['-n', 'batch'])).toBe(true);
    expect(hasGroupNameOption(['--group-name', 'batch'])).toBe(true);
    expect(hasGroupNameOption(['--group-name=batch'])).toBe(true);
    expect(hasGroupNameOption(['--group-names=batch'])).toBe(false);
  });

  it('reports only rows wider than their headers', () => {
    expect(rowShapeIssues(['1'], ['id'])).toEqual([]);
    expect(rowShapeIssues(['1', 'extra', 'tail'], ['id'])).toEqual([
      {
        column: '<record>',
        value: 'extra,tail',
        code: 'extra_columns',
        message: 'record contains fields outside the source header',
      },
    ]);
  });

  it('prepares no writer, an atomic writer, and rejects output aliasing', async () => {
    const cwd = await directory();
    const context: CliContext = { cwd, env: {} };
    expect(await prepareRejectWriter(options(), context)).toBeUndefined();
    expect(await prepareRejectWriter(options({ onInvalid: 'collect' }), context)).toBeUndefined();

    const writer = await prepareRejectWriter(
      options({ onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      context,
    );
    await writer?.write('{"ok":true}\n');
    await writer?.discard();
    await expect(readFile(join(cwd, 'rejects.jsonl'))).rejects.toMatchObject({ code: 'ENOENT' });

    await expect(
      prepareRejectWriter(options({ onInvalid: 'collect', rejects: 'same.jsonl' }), {
        cwd,
        env: {},
        outputOptions: { output: 'same.jsonl', force: true, mkdir: false },
      }),
    ).rejects.toThrow('--rejects path must differ from --output');
  });

  it('maps inferred types and invalid completion codes', () => {
    expect(
      ['boolean', 'number', 'date', 'datetime', 'timedelta', 'text', undefined].map(
        inferredSchemaType,
      ),
    ).toEqual(['boolean', 'number', 'date', 'datetime', 'text', 'text', 'text']);
    expect(invalidExitCode(options(), { read: 1, accepted: 1, rejected: 0 })).toBe(0);
    expect(invalidExitCode(options(), { read: 1, accepted: 0, rejected: 1 })).toBe(3);
    expect(
      invalidExitCode(options({ allowInvalid: true }), { read: 1, accepted: 0, rejected: 1 }),
    ).toBe(0);
  });

  it('formats record errors, completion streams, deferred values, and required options', async () => {
    const issues = [{ column: 'id', value: 'x', code: 'type', message: 'must be integer' }];
    expect(invalidRecordMessage(undefined, 2, issues)).toBe(
      '<stdin>:2: invalid record: id: must be integer',
    );
    expect(invalidRecordMessage('file.csv', 3, issues)).toContain('file.csv:3');
    expect(
      await collect(
        schemaStackErrors(
          Promise.resolve({
            exitCode: 1,
            counters: { read: 2, accepted: 1, rejected: 1 },
            error: 'failed',
          }),
        ),
      ),
    ).toBe('failed\nrecords: read=2 accepted=1 rejected=1\n');
    expect(
      await collect(
        schemaStackErrors(
          Promise.resolve({
            exitCode: 0,
            counters: { read: 1, accepted: 1, rejected: 0 },
          }),
        ),
      ),
    ).toBe('records: read=1 accepted=1 rejected=0\n');

    const pending = deferred<number>();
    pending.resolve(7);
    await expect(pending.promise).resolves.toBe(7);
    expect(requiredStackManifestValue('path', '--inputs')).toBe('path');
    expect(() => requiredStackManifestValue(undefined, '--inputs')).toThrow('--inputs is required');
  });
});

describe('csvstack schema inputs', () => {
  const context = (stdin: string): CliContext => ({ cwd: process.cwd(), env: {}, stdin });
  const args = (overrides: Partial<CsvstackArgs> = {}): CsvstackArgs =>
    ({ _: [], $0: 'simple-csv-stack', ...overrides }) as CsvstackArgs;

  it('aligns metadata, duplicate headers, absent columns, and missing values', () => {
    expect(
      logicalRecord(
        ['id', 'value', 'id'],
        ['first', 'x', 'last'],
        ['batch', 'id', 'value', 'missing'],
        { batch: 'A', id: 'metadata-id' },
      ),
    ).toEqual({ batch: 'A', id: 'metadata-id', value: 'x', missing: '' });
  });

  it('opens header, headerless, and empty inputs', async () => {
    const headers = await openSchemaStackInputs(
      [{ path: undefined, metadata: {} }],
      args(),
      context('a,b\n1,2\n'),
    );
    expect(headers[0]).toMatchObject({ headers: ['a', 'b'], firstData: undefined });
    expect(await collectRecords(schemaInputRows(headers[0]))).toEqual([
      { record: ['1', '2'], line: 2 },
    ]);

    const headerless = await openSchemaStackInputs(
      [{ path: undefined, metadata: { batch: 'A' } }],
      args({ noHeaderRow: true }),
      context('1,2\n3,4\n'),
    );
    expect(headerless[0].headers).toEqual(['a', 'b']);
    expect(await collectRecords(schemaInputRows(headerless[0]))).toHaveLength(2);

    const empty = await openSchemaStackInputs(
      [{ path: undefined, metadata: {} }],
      args(),
      context(''),
    );
    expect(empty[0].headers).toEqual([]);
    expect(await collectRecords(schemaInputRows(empty[0]))).toEqual([]);
  });

  it('loads all rows from multiple logical inputs', async () => {
    const loaded = await loadSchemaStackInputs(
      [{ path: undefined, metadata: { batch: 'A' } }],
      args({ noHeaderRow: true }),
      context('1\n2\n'),
    );
    expect(loaded).toMatchObject([
      {
        metadata: { batch: 'A' },
        headers: ['a'],
        rows: [
          { record: ['1'], line: 1 },
          { record: ['2'], line: 2 },
        ],
      },
    ]);
  });
});

const collectRecords = async (
  stream: AsyncIterable<{ record: string[]; line: number }>,
): Promise<Array<{ record: string[]; line: number }>> => {
  const records = [];
  for await (const record of stream) records.push(record);
  return records;
};
