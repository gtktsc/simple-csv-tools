import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { afterEach, describe, expect, it } from 'vitest';

import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import {
  publishExecutionManifest,
  stageStreamingQueryOutput,
  stageWorkflowResults,
} from '@cli/commands/csvsql-script/database';
import { discardAtomicOutput } from '@cli/output';
import type { PreparedResultTarget, SqliteDatabaseCompat } from '@csv-types/csvsql-script';

import { throwValue } from './test-values.js';

const directories: string[] = [];
const args: CsvsqlArgs = { _: [], sqlDelimiter: ';', minColLen: 1, colLenMultiplier: 1 };

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvsql-database-output-'));
  directories.push(path);
  return path;
};

const target = (name: string, path: string): PreparedResultTarget => ({
  name,
  path,
  stdout: false,
  target: { path, force: true },
});

describe('csvsql workflow output staging', () => {
  it('requires a final streaming query and normalizes setup failures', async () => {
    const cwd = await directory();
    const database = new DatabaseSync(':memory:') as SqliteDatabaseCompat;

    await expect(
      stageStreamingQueryOutput(database, [], args, join(cwd, 'none.csv')),
    ).rejects.toThrow('streaming query workflow requires a query');
    await expect(
      stageStreamingQueryOutput(database, ['invalid sql', 'select 1'], args, join(cwd, 'bad.csv')),
    ).rejects.toThrow('OperationalError');
    await expect(
      stageStreamingQueryOutput(database, ['invalid sql'], args, join(cwd, 'bad-last.csv')),
    ).rejects.toThrow('OperationalError');
    database.close();
  });

  it('stages empty mutations and BOM-prefixed query results', async () => {
    const cwd = await directory();
    const database = new DatabaseSync(':memory:') as SqliteDatabaseCompat;
    const empty = await stageStreamingQueryOutput(
      database,
      ['create table items (id integer)'],
      args,
      join(cwd, 'empty.csv'),
    );
    expect(await readFile(empty.temporaryPath, 'utf8')).toBe('');
    await discardAtomicOutput(empty);

    const output = await stageStreamingQueryOutput(
      database,
      ['insert into items values (1)', 'select id from items'],
      { ...args, addBom: true },
      join(cwd, 'result.csv'),
    );
    expect(await readFile(output.temporaryPath, 'utf8')).toBe('\uFEFFid\n1\n');
    await discardAtomicOutput(output);
    database.close();
  });

  it('discards earlier results when a later target cannot be staged', async () => {
    const cwd = await directory();
    const database = new DatabaseSync(':memory:') as SqliteDatabaseCompat;
    database.exec('create table first (id integer); insert into first values (1);');
    database.exec('create table second (id integer); insert into second values (2);');

    await expect(
      stageWorkflowResults(database, [
        target('first', join(cwd, 'first.csv')),
        target('second', join(cwd, 'missing', 'second.csv')),
      ]),
    ).rejects.toThrow();
    expect((await readdir(cwd)).filter((name) => name.includes('first.csv'))).toEqual([]);
    database.close();
  });

  it('normalizes non-Error row iterator failures', async () => {
    const cwd = await directory();
    const rows: Iterable<unknown> = {
      [Symbol.iterator]: () => ({ next: () => throwValue('row failed') }),
    };
    const database: SqliteDatabaseCompat = {
      aggregate: () => undefined,
      close: () => undefined,
      exec: () => undefined,
      function: () => undefined,
      prepare: () => ({
        all: () => [],
        columns: () => [{ name: 'id' }],
        iterate: () => rows,
        run: () => undefined,
        setReadBigInts: () => undefined,
        setReturnArrays: () => undefined,
      }),
    };

    await expect(
      stageWorkflowResults(database, [target('items', join(cwd, 'items.csv'))]),
    ).rejects.toThrow('row failed');
  });

  it('returns manifest text when publication cannot be staged', async () => {
    const cwd = await directory();
    const manifest = '{"status":"failed"}\n';

    await expect(
      publishExecutionManifest(
        { path: join(cwd, 'missing', 'manifest.json'), force: true },
        manifest,
      ),
    ).resolves.toBe(manifest);
  });
});
