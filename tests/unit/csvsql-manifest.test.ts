import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvsql } from '@cli/commands/csvsql';

import { runCommand } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const setup = async (): Promise<{ directory: string; manifest: string; schema: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-sql-manifest-'));
  directories.push(directory);
  await mkdir(join(directory, 'data'));
  await writeFile(join(directory, 'data', 'a.csv'), 'id,amount,a_only\n01,1.20,A\n');
  await writeFile(join(directory, 'data', 'b.csv'), 'id,amount,b_only\n02,2.34,B\n');
  const manifest = join(directory, 'sources.csv');
  await writeFile(
    manifest,
    'line_file,source_key,month,one_off\ndata/b.csv,B,8,false\ndata/a.csv,A,7,true\n',
  );
  const schema = join(directory, 'schema.json');
  await writeFile(
    schema,
    JSON.stringify({
      source_key: { type: 'text' },
      month: { type: 'integer' },
      one_off: { type: 'boolean' },
      id: { type: 'text', required: true },
      amount: { type: 'decimal', scale: 2 },
    }),
  );
  return { directory, manifest, schema };
};

const manifestArgs = (manifest: string, schema: string): string[] => [
  '--inputs',
  manifest,
  '--path-column',
  'line_file',
  '--metadata',
  'source_key,month,one_off',
  '--schema',
  schema,
  '-y',
  '0',
];

describe('csvsql input manifest', () => {
  it('loads all sources once into lines with typed metadata', async () => {
    const { directory, manifest, schema } = await setup();
    const result = await runCommand(
      csvsql,
      [
        ...manifestArgs(manifest, schema),
        '--query',
        'SELECT source_key, month, one_off, id, amount, a_only, b_only FROM lines ORDER BY rowid',
      ],
      { cwd: directory },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'source_key,month,one_off,id,amount,a_only,b_only\nB,8,0,02,2.34,,B\nA,7,1,01,1.20,A,\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });

  it('supports a single table override and exact aggregate', async () => {
    const { directory, manifest, schema } = await setup();
    const result = await runCommand(
      csvsql,
      [
        ...manifestArgs(manifest, schema),
        '--tables',
        'charges',
        '--query',
        'SELECT DECIMAL_SUM(amount) AS total FROM charges',
      ],
      { cwd: directory },
    );

    expect(result.stdout).toBe('total\n3.54\n');
    expect(result.exitCode).toBe(0);
  });

  it('rejects positional inputs and multiple table names', async () => {
    const { directory, manifest, schema } = await setup();
    const positional = await runCommand(
      csvsql,
      [...manifestArgs(manifest, schema), join(directory, 'data', 'a.csv')],
      { cwd: directory },
    );
    expect(positional.exitCode).toBe(2);
    expect(positional.stderr).toContain('--inputs excludes positional files');

    const tables = await runCommand(
      csvsql,
      [...manifestArgs(manifest, schema), '--tables', 'one,two'],
      { cwd: directory },
    );
    expect(tables.exitCode).toBe(2);
    expect(tables.stderr).toContain('at most one --tables name');
  });
});
