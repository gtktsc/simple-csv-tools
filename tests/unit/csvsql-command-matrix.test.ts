import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvsql, csvsqlStream } from '@cli/commands/csvsql';
import { collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvsql-command-matrix-'));
  directories.push(path);
  return path;
};

describe('csvsql command orchestration matrix', () => {
  it('executes script mode through the buffered public command', async () => {
    const cwd = await directory();
    await writeFile(join(cwd, 'input.csv'), 'id\n1\n');
    await writeFile(join(cwd, 'script.sql'), 'CREATE TEMP TABLE result AS SELECT * FROM lines;');
    const result = await runCommand(
      csvsql,
      [
        'input.csv',
        '--script',
        'script.sql',
        '--result',
        'result=result.csv',
        '--execution-manifest',
        'execution.json',
      ],
      { cwd },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('records: read=1 accepted=1 rejected=0');
    expect(await readFile(join(cwd, 'result.csv'), 'utf8')).toBe('id\n1\n');
  });

  it('routes query-file fallback and rejects an inline query conflict', async () => {
    const cwd = await directory();
    await writeFile(join(cwd, 'query.sql'), 'SELECT 1');
    const fallback = await runCommand(
      csvsql,
      ['--query-file', 'query.sql', '--dialect', 'postgresql'],
      { cwd, stdin: 'id\n1\n' },
    );
    expect(fallback.exitCode).toBe(2);
    expect(fallback.stderr).toContain('--dialect option is only valid');

    const conflict = await runCommand(
      csvsql,
      ['--query-file', 'query.sql', '--query', 'SELECT 2', '--dialect', 'postgresql'],
      { cwd, stdin: 'id\n1\n' },
    );
    expect(conflict.exitCode).toBe(2);
    expect(conflict.stderr).toContain('--query-file and --query are mutually exclusive');
  });

  it('maps schema fail-mode records through InvalidSchemaSqlRecordError', async () => {
    const cwd = await directory();
    await writeFile(
      join(cwd, 'schema.json'),
      JSON.stringify({ id: { type: 'integer', required: true } }),
    );
    const result = await runCommand(csvsql, ['--schema', 'schema.json'], {
      cwd,
      stdin: 'id\nbad\n',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('invalid record');
    expect(result.stderr).toContain('records: read=1 accepted=0 rejected=1');
  });

  it('returns legacy validation and insert-without-database results', async () => {
    const invalid = await runCommand(csvsql, ['--no-create'], { stdin: 'id\n1\n' });
    expect(invalid.exitCode).toBe(2);
    expect(invalid.stderr).toContain('--no-create option');

    const insert = await runCommand(csvsql, ['--insert'], { stdin: 'id\n1\n' });
    expect(insert.exitCode).toBe(2);
    expect(insert.stderr).toContain('--insert option is only valid');
  });

  it('handles empty, header-only, skipped stdin, and no-inference tables', async () => {
    const empty = await runCommand(csvsql, [], { stdin: '' });
    expect(empty.exitCode).toBe(0);
    expect(empty.stdout).toBe('');

    const headerOnly = await runCommand(csvsql, [], { stdin: 'id\n' });
    expect(headerOnly.stdout).toBe('');

    const text = await runCommand(csvsql, ['--no-inference', '--skip-lines', '1'], {
      stdin: 'metadata\nid\n1\n',
    });
    expect(text.stdout).toContain('id VARCHAR NOT NULL');
  });

  it('uses positional paths, explicit tables, and fallback table names', async () => {
    const cwd = await directory();
    await writeFile(join(cwd, 'first.csv'), 'id\n1\n');
    await writeFile(join(cwd, 'second file.csv'), 'id\n2\n');
    const result = await runCommand(
      csvsql,
      ['--tables', 'chosen', 'first.csv', 'second file.csv'],
      { cwd },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('CREATE TABLE chosen');
    expect(result.stdout).toContain('CREATE TABLE second_file');
  });

  it('materializes manifest sources with explicit metadata and table name', async () => {
    const cwd = await directory();
    await writeFile(join(cwd, 'source.csv'), 'id\n1\n');
    await writeFile(join(cwd, 'inputs.csv'), 'path,batch\nsource.csv,A\n');
    const result = await runCommand(
      csvsql,
      [
        '--inputs',
        'inputs.csv',
        '--path-column',
        'path',
        '--metadata',
        'batch',
        '--tables',
        'chosen',
      ],
      { cwd },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('CREATE TABLE chosen');
    expect(result.stdout).toContain('batch VARCHAR NOT NULL');

    const defaultTable = await runCommand(
      csvsql,
      ['--inputs', 'inputs.csv', '--path-column', 'path', '--metadata', 'batch'],
      { cwd },
    );
    expect(defaultTable.stdout).toContain('CREATE TABLE lines');

    const conflict = await runCommand(
      csvsql,
      ['source.csv', '--inputs', 'inputs.csv', '--path-column', 'path'],
      { cwd },
    );
    expect(conflict.exitCode).toBe(2);
    expect(conflict.stderr).toContain('--inputs excludes positional files');
  });

  it('omits CREATE statements for database no-create mode', async () => {
    const result = await runCommand(
      csvsql,
      ['--db', 'sqlite:///:memory:', '--insert', '--no-create'],
      { stdin: 'id\n1\n' },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('no such table');
  });

  it('adapts buffered success and error results through csvsqlStream', async () => {
    const success = await collectCliStreamResult(
      csvsqlStream(['--dialect', 'postgresql', '-y', '0'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'id\n1\n',
      }),
    );
    expect(success.stdout).toContain('CREATE TABLE stdin');
    expect(success.stderr).toBe('');

    const failure = await collectCliStreamResult(
      csvsqlStream(['--no-create'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'id\n1\n',
      }),
    );
    expect(failure.exitCode).toBe(2);
    expect(failure.stdout).toBe('');
    expect(failure.stderr).toContain('--no-create option');
  });
});
