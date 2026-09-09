import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import {
  prepareQueryConfiguration,
  prepareWorkflowConfiguration,
} from '@cli/commands/csvsql-script/configuration';
import {
  defaultHeaders,
  deferred,
  formatWorkflowCell,
  logicalWorkflowRecord,
  quoteIdentifier,
  registerDecimalFunctions,
  requiredWorkflowValue,
  scriptWorkflowErrors,
  workflowBindValue,
  workflowInputRows,
  workflowRowShapeIssues,
  workflowSqliteType,
} from '@cli/commands/csvsql-script/helpers';
import {
  inferWorkflowTypes,
  openWorkflowInputs,
  positionalWorkflowSources,
  validateSourceSchemas,
} from '@cli/commands/csvsql-script/input';
import type { InputManifestCommandOptions } from '@cli/input-manifest-options';
import type { CliContext } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type { SqlWorkflowOptions } from '@cli/sql-workflow-options';
import type {
  ImportConfiguration,
  OpenWorkflowInput,
  SqliteDatabaseCompat,
} from '@csv-types/csvsql-script';
import type { InputSchemaColumn } from '@services/schema/input-schema';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvsql-script-domain-'));
  directories.push(path);
  return path;
};

const context = (cwd: string, overrides: Partial<CliContext> = {}): CliContext => ({
  cwd,
  env: {},
  ...overrides,
});

const schemaOptions = (overrides: Partial<SchemaCommandOptions> = {}): SchemaCommandOptions => ({
  argv: [],
  active: false,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail',
  allowInvalid: false,
  ...overrides,
});

const manifestOptions = (
  overrides: Partial<InputManifestCommandOptions> = {},
): InputManifestCommandOptions => ({
  argv: [],
  active: false,
  metadata: [],
  ...overrides,
});

const workflow = (overrides: Partial<SqlWorkflowOptions> = {}): SqlWorkflowOptions => ({
  argv: [],
  active: true,
  results: [],
  ...overrides,
});

const args = (overrides: Partial<CsvsqlArgs> = {}): CsvsqlArgs => ({
  _: [],
  sqlDelimiter: ';',
  minColLen: 1,
  colLenMultiplier: 1,
  ...overrides,
});

const column = (type: InputSchemaColumn['type']): InputSchemaColumn => ({
  type,
  required: false,
});

const openInput = (
  headers: string[],
  rows: string[][],
  metadata: Readonly<Record<string, string>> = {},
): OpenWorkflowInput => {
  const records = rows.map((record, index) => ({ record, line: index + 2 }));
  const iterator = (async function* () {
    yield* records;
  })()[Symbol.asyncIterator]();
  return { path: 'input.csv', source: 'input.csv', metadata, headers, iterator };
};

const collect = async (stream: AsyncIterable<string>): Promise<string> => {
  let value = '';
  for await (const chunk of stream) value += chunk;
  return value;
};

describe('csvsql script helpers', () => {
  it('replays a consumed first record before the remaining input iterator', async () => {
    const input = openInput(['id'], [['2']]);
    const records: string[][] = [];
    for await (const item of workflowInputRows({
      ...input,
      firstData: { record: ['1'], line: 1 },
    })) {
      records.push(item.record);
    }
    expect(records).toEqual([['1'], ['2']]);
  });

  it('maps every schema value and SQLite affinity', () => {
    expect(workflowBindValue('x', column('text'), false)).toBeNull();
    expect(workflowBindValue('', column('number'), true)).toBeNull();
    expect(workflowBindValue('12', column('integer'), true)).toBe(12n);
    expect(workflowBindValue('1.25', column('number'), true)).toBe(1.25);
    expect(workflowBindValue('True', column('boolean'), true)).toBe(1);
    expect(workflowBindValue('False', column('boolean'), true)).toBe(0);
    expect(workflowBindValue('', column('text'), true)).toBe('');
    expect(
      ['integer', 'boolean', 'number', 'date', 'text'].map((type) =>
        workflowSqliteType(column(type as InputSchemaColumn['type'])),
      ),
    ).toEqual(['INTEGER', 'INTEGER', 'REAL', 'TEXT', 'TEXT']);
  });

  it('formats cells, identifiers, spreadsheet headers, and row-shape issues', () => {
    expect(formatWorkflowCell(null)).toBe('');
    expect(formatWorkflowCell(new Uint8Array([104, 105]))).toBe('hi');
    expect(formatWorkflowCell(1.25)).toBe('1.25');
    expect(formatWorkflowCell(7n)).toBe('7');
    expect(quoteIdentifier('a"b')).toBe('"a""b"');
    expect(defaultHeaders(0)).toEqual([]);
    expect(defaultHeaders(28)).toEqual([...Array.from('abcdefghijklmnopqrstuvwxyz'), 'aa', 'ab']);
    expect(workflowRowShapeIssues(['1'], ['id'])).toEqual([]);
    expect(workflowRowShapeIssues(['1', 'x', 'y'], ['id'])).toMatchObject([
      { column: '<record>', value: 'x,y', code: 'extra_columns' },
    ]);
  });

  it('builds logical records using metadata and the last duplicate header', () => {
    const input = openInput(['id', 'value', 'id'], [], { batch: 'A', id: 'metadata' });
    expect(
      logicalWorkflowRecord(input, ['first', 'x', 'last'], ['batch'], ['id', 'value']),
    ).toEqual({
      batch: 'A',
      id: 'last',
      value: 'x',
    });
  });

  it('registers exact decimal aggregate and scalar callbacks', () => {
    let step:
      | ((accumulator: string | null, value: string | bigint | number | null) => string | null)
      | undefined;
    let round: ((value: string | bigint | number, scale: bigint) => string) | undefined;
    const database = {
      aggregate: (_name, options) => {
        step = options.step;
      },
      function: (_name, _options, callback) => {
        round = callback;
      },
      close: () => undefined,
      exec: () => undefined,
      prepare: () => ({ all: () => [], run: () => undefined }),
    } satisfies SqliteDatabaseCompat;

    registerDecimalFunctions(database);
    expect(step?.(step(null, '1.20'), 2n)).toBe('3.20');
    expect(round?.('1.255', 2n)).toBe('1.26');
  });

  it('streams completion diagnostics and resolves required/deferred values', async () => {
    expect(
      await collect(
        scriptWorkflowErrors(
          Promise.resolve({
            exitCode: 1,
            counters: { read: 2, accepted: 1, rejected: 1 },
            error: 'failed',
            manifestFallback: '{"status":"failed"}\n',
          }),
        ),
      ),
    ).toBe('failed\n{"status":"failed"}\nrecords: read=2 accepted=1 rejected=1\n');
    expect(
      await collect(
        scriptWorkflowErrors(
          Promise.resolve({
            exitCode: 0,
            counters: { read: 1, accepted: 1, rejected: 0 },
            reportRecords: false,
          }),
        ),
      ),
    ).toBe('');
    const pending = deferred<number>();
    pending.resolve(9);
    await expect(pending.promise).resolves.toBe(9);
    expect(requiredWorkflowValue('value', '--value')).toBe('value');
    expect(() => requiredWorkflowValue(undefined, '--value')).toThrow('--value is required');
  });
});

describe('csvsql script inputs', () => {
  it('resolves positional sources and spools every stdin provider', async () => {
    const cwd = await directory();
    expect(
      await positionalWorkflowSources(args({ _: ['relative.csv'] }), context(cwd), cwd),
    ).toEqual([{ path: resolve(cwd, 'relative.csv'), source: 'relative.csv', metadata: {} }]);

    const providers: CliContext[] = [
      context(cwd, { stdinBuffer: Buffer.from('buffer') }),
      context(cwd, { readStdinBuffer: async () => Buffer.from('lazy-buffer') }),
      context(cwd, { stdin: 'text' }),
      context(cwd, { readStdin: async () => 'lazy-text' }),
      context(cwd, {
        readStdinStream: () =>
          (async function* () {
            yield Buffer.from('stream-');
            yield Buffer.from('text');
          })(),
      }),
    ];
    for (const [index, provider] of providers.entries()) {
      const target = await directory();
      const source = await positionalWorkflowSources(args(), provider, target);
      expect(source[0].source).toBe('<stdin>');
      expect(await readFile(source[0].path, 'utf8')).toBe(
        ['buffer', 'lazy-buffer', 'text', 'lazy-text', 'stream-text'][index],
      );
    }
  });

  it('opens header, headerless, and empty CSV files', async () => {
    const cwd = await directory();
    const header = join(cwd, 'header.csv');
    const headerless = join(cwd, 'headerless.csv');
    const empty = join(cwd, 'empty.csv');
    await writeFile(header, 'a,b\n1,2\n');
    await writeFile(headerless, '1,2\n3,4\n');
    await writeFile(empty, '');
    const sources = [header, headerless, empty].map((path) => ({
      path,
      source: path,
      metadata: {},
    }));

    const withHeader = await openWorkflowInputs([sources[0]], args(), context(cwd));
    expect(withHeader[0].headers).toEqual(['a', 'b']);
    expect((await withHeader[0].iterator.next()).value).toMatchObject({ record: ['1', '2'] });
    const withoutHeader = await openWorkflowInputs(
      [sources[1]],
      args({ noHeaderRow: true }),
      context(cwd),
    );
    expect(withoutHeader[0]).toMatchObject({
      headers: ['a', 'b'],
      firstData: { record: ['1', '2'] },
    });
    expect((await openWorkflowInputs([sources[2]], args(), context(cwd)))[0].headers).toEqual([]);
  });

  it('validates strict source schemas', () => {
    const configuration: ImportConfiguration = {
      args: args(),
      schema: new Map([['id', { type: 'integer', required: true }]]),
      metadataHeaders: [],
      sources: [],
      tableName: 'lines',
    };
    expect(() => {
      validateSourceSchemas(
        [openInput(['id'], [])],
        configuration,
        schemaOptions({ strictSchema: true }),
      );
    }).not.toThrow();
    expect(() => {
      validateSourceSchemas(
        [openInput(['id', 'extra'], [])],
        configuration,
        schemaOptions({ strictSchema: true }),
      );
    }).toThrow('column is not described by schema: extra');
  });

  it('infers boolean, number, date, datetime, timedelta-text, and ordinary text', async () => {
    const inferred = await inferWorkflowTypes(
      [
        openInput(
          ['flag', 'number', 'date', 'datetime', 'duration', 'text'],
          [
            ['True', '1.5', '2024-01-01', '2024-01-01 12:30:00', '1:30', 'alpha'],
            ['False', '', '2024-01-02', '2024-01-02 13:30:00', '2:30', 'beta'],
          ],
          { batch: 'A' },
        ),
      ],
      ['batch', 'never-seen'],
      ['flag', 'number', 'date', 'datetime', 'duration', 'text'],
      args({ dateFormat: '%Y-%m-%d', datetimeFormat: '%Y-%m-%d %H:%M:%S' }),
    );
    expect(Object.fromEntries(inferred)).toEqual({
      batch: 'text',
      'never-seen': 'boolean',
      flag: 'boolean',
      number: 'number',
      date: 'date',
      datetime: 'datetime',
      duration: 'text',
      text: 'text',
    });

    const natural = await inferWorkflowTypes(
      [
        openInput(
          ['date', 'datetime'],
          [
            ['2024-01-01', '2024-01-01 12:30:00'],
            ['2024-01-02', '2024-01-02 13:30:00'],
          ],
        ),
      ],
      [],
      ['date', 'datetime'],
      args(),
    );
    expect(Object.fromEntries(natural)).toEqual({ date: 'date', datetime: 'datetime' });
  });
});

describe('csvsql workflow configuration', () => {
  it('loads inline, file-backed, delimited, and query-file queries', async () => {
    const cwd = await directory();
    const source = join(cwd, 'my data.csv');
    const queryPath = join(cwd, 'inline.sql');
    const queryFile = join(cwd, 'query-file.sql');
    await writeFile(source, 'id\n1\n');
    await writeFile(queryPath, 'SELECT 2');
    await writeFile(queryFile, 'SELECT 3; ; SELECT 4');

    const inline = await prepareQueryConfiguration(
      workflow({ argv: [source, '--query', 'SELECT 1;; SELECT 2'] }),
      schemaOptions(),
      manifestOptions(),
      context(cwd),
      cwd,
    );
    expect(inline.tableName).toBe('my_data');
    expect(inline.queries).toEqual(['SELECT 1', 'SELECT 2']);

    const pathArgument = await prepareQueryConfiguration(
      workflow({ argv: [source, '--query', queryPath] }),
      schemaOptions(),
      manifestOptions(),
      context(cwd),
      cwd,
    );
    expect(pathArgument.queries).toEqual(['SELECT 2']);

    const fromFile = await prepareQueryConfiguration(
      workflow({ argv: [source], queryFile }),
      schemaOptions(),
      manifestOptions(),
      context(cwd),
      cwd,
    );
    expect(fromFile.queries).toEqual(['SELECT 3', 'SELECT 4']);
  });

  it('rejects invalid query workflow combinations', async () => {
    const cwd = await directory();
    const cases: Array<[SqlWorkflowOptions, InputManifestCommandOptions, string]> = [
      [
        workflow({ argv: ['--db', 'sqlite:///x', '--query', 'SELECT 1'] }),
        manifestOptions(),
        'local SQLite only',
      ],
      [
        workflow({ argv: ['--dialect', 'sqlite', '--query', 'SELECT 1'] }),
        manifestOptions(),
        'local SQLite only',
      ],
      [
        workflow({ argv: ['--tables', 'a,b', '--query', 'SELECT 1'] }),
        manifestOptions(),
        'at most one',
      ],
      [
        workflow({ argv: ['input.csv', '--query', 'SELECT 1'] }),
        manifestOptions({ active: true }),
        '--inputs excludes',
      ],
      [
        workflow({ argv: ['--query', 'SELECT 1'], queryFile: 'query.sql' }),
        manifestOptions(),
        'mutually exclusive',
      ],
      [workflow(), manifestOptions(), 'requires a query'],
    ];
    for (const [value, manifest, message] of cases) {
      await expect(
        prepareQueryConfiguration(value, schemaOptions(), manifest, context(cwd), cwd),
      ).rejects.toThrow(message);
    }
  });

  it('prepares stdin, explicit tables, reject writers, and output collision errors', async () => {
    const cwd = await directory();
    const prepared = await prepareQueryConfiguration(
      workflow({ argv: ['--tables', 'chosen', '--query', 'SELECT 1'] }),
      schemaOptions({ onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      manifestOptions(),
      context(cwd, {
        stdin: 'id\n1\n',
        outputOptions: { output: '-', force: false, mkdir: false },
      }),
      cwd,
    );
    expect(prepared.tableName).toBe('chosen');
    expect(prepared.sources[0].source).toBe('<stdin>');
    await prepared.rejectWriter?.discard();

    await expect(
      prepareQueryConfiguration(
        workflow({ argv: ['--query', 'SELECT 1'] }),
        schemaOptions({ onInvalid: 'collect', rejects: 'same.jsonl' }),
        manifestOptions(),
        context(cwd, {
          stdin: '',
          outputOptions: { output: 'same.jsonl', force: true, mkdir: false },
        }),
        await directory(),
      ),
    ).rejects.toThrow('--rejects path must differ from --output');
  });

  it('rejects invalid script combinations before execution', async () => {
    const cwd = await directory();
    const cases: Array<[string[], InputManifestCommandOptions, Partial<CliContext>, string]> = [
      [['--query', 'SELECT 1'], manifestOptions(), {}, '--script excludes'],
      [['--db', 'sqlite:///x'], manifestOptions(), {}, 'local SQLite only'],
      [['--dialect', 'sqlite'], manifestOptions(), {}, 'local SQLite only'],
      [
        [],
        manifestOptions(),
        { outputOptions: { output: 'out.csv', force: false, mkdir: false } },
        '--script excludes --output',
      ],
      [['--tables', 'a,b'], manifestOptions(), {}, 'at most one'],
      [['input.csv'], manifestOptions({ active: true }), {}, '--inputs excludes'],
    ];
    for (const [argv, manifest, contextOverrides, message] of cases) {
      await expect(
        prepareWorkflowConfiguration(
          workflow({
            argv,
            script: 'missing.sql',
            executionManifest: 'execution.json',
            results: [{ name: 'x', path: 'x.csv' }],
          }),
          schemaOptions(),
          manifest,
          context(cwd, contextOverrides),
          cwd,
        ),
      ).rejects.toThrow(message);
    }
  });

  it('prepares script result targets and rejects colliding public paths', async () => {
    const cwd = await directory();
    await writeFile(join(cwd, 'script.sql'), 'SELECT 1;');
    await writeFile(join(cwd, 'input.csv'), 'id\n1\n');
    const base = workflow({
      argv: ['input.csv'],
      script: 'script.sql',
      executionManifest: 'execution.json',
      results: [
        { name: 'stdout', path: '-' },
        { name: 'file', path: 'result.csv' },
      ],
    });
    const prepared = await prepareWorkflowConfiguration(
      base,
      schemaOptions({ onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      manifestOptions(),
      context(cwd, { outputOptions: { force: false, mkdir: true } }),
      cwd,
    );
    expect(prepared).toMatchObject({ tableName: 'lines', script: 'SELECT 1;' });
    expect(prepared.resultTargets.map(({ stdout }) => stdout)).toEqual([true, false]);
    await prepared.rejectWriter?.discard();

    await expect(
      prepareWorkflowConfiguration(
        workflow({ ...base, executionManifest: 'result.csv' }),
        schemaOptions(),
        manifestOptions(),
        context(cwd),
        cwd,
      ),
    ).rejects.toThrow('paths must be unique');
    await expect(
      prepareWorkflowConfiguration(
        base,
        schemaOptions({ onInvalid: 'collect', rejects: 'result.csv' }),
        manifestOptions(),
        context(cwd),
        cwd,
      ),
    ).rejects.toThrow('--rejects path must differ');
  });
});
