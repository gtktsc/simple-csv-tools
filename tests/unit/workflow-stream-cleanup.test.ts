import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { importWorkflowDatabase } from '@cli/commands/csvsql-script/configuration';
import { workflowInputRows } from '@cli/commands/csvsql-script/helpers';
import { csvstackSchemaStream } from '@cli/commands/csvstack/schema';
import { openSchemaStackInputs, schemaInputRows } from '@cli/commands/csvstack/schema-input';
import * as stackValidation from '@cli/commands/csvstack/validation';
import { collectCliStreamResult } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type { CsvStreamRecord } from '@csv-types/csv';

const directories: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

const options: SchemaCommandOptions = {
  argv: [],
  active: true,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail',
  allowInvalid: false,
};

describe('workflow input ownership', () => {
  it('closes every opened SQL source after an import fails in the first input', async () => {
    let started = 0;
    const closed: number[] = [];
    async function* input(): AsyncIterable<Uint8Array> {
      const source = ++started;
      try {
        yield Buffer.from('a\n');
        yield Buffer.from('1,2\n');
        for (let index = 0; index < 100; index += 1) yield Buffer.from(`${'x'.repeat(32_768)}\n`);
      } finally {
        closed.push(source);
      }
    }
    await expect(
      importWorkflowDatabase(
        ':memory:',
        {
          args: { _: [], noInference: true, sqlDelimiter: ';', minColLen: 1, colLenMultiplier: 1 },
          metadataHeaders: [],
          sources: [1, 2].map((index) => ({ path: '-', source: String(index), metadata: {} })),
          tableName: 'lines',
        },
        options,
        { cwd: process.cwd(), env: {}, readStdinStream: input },
        { read: 0, accepted: 0, rejected: 0 },
      ),
    ).rejects.toThrow('invalid record');
    expect(closed.sort()).toEqual([1, 2]);
  });

  it('closes earlier schema inputs when a later header fails', async () => {
    let started = 0;
    let closed = false;
    const failure = new Error('later header failed');
    async function* input(): AsyncIterable<Uint8Array> {
      started += 1;
      if (started === 2) throw failure;
      try {
        yield Buffer.from('a\n');
        yield Buffer.from('1\n');
      } finally {
        closed = true;
      }
    }
    await expect(
      openSchemaStackInputs(
        [
          { path: undefined, metadata: {} },
          { path: undefined, metadata: {} },
        ],
        { _: [] },
        { cwd: process.cwd(), env: {}, readStdinStream: input },
      ),
    ).rejects.toBe(failure);
    expect(closed).toBe(true);
  });

  it.each([
    ['schema stack', schemaInputRows],
    ['SQL workflow', workflowInputRows],
  ] as const)('%s closes a partially consumed row source', async (_name, rows) => {
    let closed = false;
    async function* source(): AsyncIterableIterator<CsvStreamRecord> {
      try {
        yield { record: ['a'], line: 1 };
        yield { record: ['1'], line: 2 };
        yield { record: ['2'], line: 3 };
      } finally {
        closed = true;
      }
    }
    const iterator = source();
    await iterator.next();
    for await (const row of rows({
      path: '-',
      source: '<stdin>',
      metadata: {},
      headers: ['a'],
      iterator,
    })) {
      expect(row.record).toEqual(['1']);
      break;
    }
    expect(closed).toBe(true);
  });
});

describe('schema stack completion', () => {
  it('discards an inferred-schema rejects writer when a reject write fails', async () => {
    const failure = new Error('reject write failed');
    const discard = vi.fn(async () => undefined);
    vi.spyOn(stackValidation, 'prepareRejectWriter').mockResolvedValue({
      write: async () => {
        throw failure;
      },
      finish: async () => {
        throw new Error('finish must not run');
      },
      discard,
    });
    const result = await collectCliStreamResult(
      csvstackSchemaStream(
        { ...options, inferSchema: true, onInvalid: 'collect', rejects: 'rejects.jsonl' },
        { argv: [], active: false, metadata: [] },
        { argv: [] },
        { cwd: process.cwd(), env: {}, stdin: 'a\n1,extra\n' },
      ),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(failure.message);
    expect(discard).toHaveBeenCalledOnce();
  });

  it('discards rejects, closes input, and settles completion when output stops after its BOM', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csv-schema-cancel-'));
    directories.push(cwd);
    let closed = false;
    async function* input(): AsyncIterable<Uint8Array> {
      try {
        yield Buffer.from('a\n');
        yield Buffer.from('1\n');
      } finally {
        closed = true;
      }
    }
    const result = csvstackSchemaStream(
      { ...options, onInvalid: 'collect', rejects: 'rejects.jsonl' },
      { argv: ['--add-bom'], active: false, metadata: [] },
      { argv: [] },
      { cwd, env: {}, readStdinStream: input },
    );
    const completed = vi.fn();
    void Promise.resolve(result.exitCode).then(completed);
    const iterator = result.stdout[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ done: false, value: '\uFEFF' });
    await iterator.return?.();
    await Promise.resolve();

    expect(closed).toBe(true);
    expect(completed).toHaveBeenCalledWith(1);
    expect(await readdir(cwd)).toEqual([]);
  });

  it('closes open sources after strict header validation fails', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csv-schema-header-'));
    directories.push(cwd);
    await writeFile(join(cwd, 'schema.json'), JSON.stringify({ a: { type: 'text' } }));
    let closed = false;
    async function* input(): AsyncIterable<Uint8Array> {
      try {
        yield Buffer.from('a,b\n');
        yield Buffer.from('1,2\n');
      } finally {
        closed = true;
      }
    }
    const result = await collectCliStreamResult(
      csvstackSchemaStream(
        { ...options, schema: 'schema.json', strictSchema: true },
        { argv: [], active: false, metadata: [] },
        { argv: [] },
        { cwd, env: {}, readStdinStream: input },
      ),
    );

    expect(result.exitCode).toBe(1);
    expect(closed).toBe(true);
  });
});
