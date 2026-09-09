import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { loadNodeSqlite } from '@adapters/sql/sqlite';
import { csvsql } from '@cli/commands/csvsql';

import { fixturePath, runCommand } from '../helpers/run-command.js';

const schema = fixturePath('sql-types.schema.json');
const input = [
  'id,month,active,issued,created,amount,ratio',
  '01,7,yes,20240229,20240229230506,16253093.77,1.5',
  '02,8,no,20240101,20240101000000,0.01,2',
  '',
].join('\n');
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

describe('csvsql explicit schema', () => {
  it('preserves text and executes exact decimal functions in local SQLite', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '-y',
        '0',
        '--query',
        'SELECT id, month, active, amount FROM stdin ORDER BY id',
        '--query',
        'SELECT DECIMAL_SUM(amount) AS total, DECIMAL_ROUND(DECIMAL_SUM(amount), 2) AS rounded FROM stdin',
      ],
      { stdin: input },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'total,rounded\n16253093.78,16253093.78\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });

  it('normalizes all schema types for SQLite bindings', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '-y',
        '0',
        '--query',
        'SELECT id, month, active, issued, created, amount, ratio FROM stdin ORDER BY id',
      ],
      { stdin: input },
    );

    expect(result.stdout).toBe(
      'id,month,active,issued,created,amount,ratio\n01,7,1,2024-02-29,2024-02-29 23:05:06,16253093.77,1.5\n02,8,0,2024-01-01,2024-01-01 00:00:00,0.01,2.0\n',
    );
  });

  it('generates native DECIMAL(38, scale) and BIGINT for external dialect DDL', async () => {
    const result = await runCommand(
      csvsql,
      ['--schema', schema, '--dialect', 'postgresql', '-y', '0'],
      { stdin: input },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('month BIGINT NOT NULL');
    expect(result.stdout).toContain('amount DECIMAL(38, 2) NOT NULL');
    expect(result.stderr).toBe('records: read=2 accepted=2 rejected=0\n');
  });

  it('stores schema decimal as exact TEXT in a local SQLite database', async () => {
    const sqlite = await loadNodeSqlite();
    if (!sqlite) throw new Error('node:sqlite is not available');
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-sql-decimal-'));
    temporaryDirectories.push(directory);
    const databasePath = join(directory, 'decimal.db');
    const result = await runCommand(
      csvsql,
      ['--schema', schema, '--db', `sqlite:///${databasePath}`, '--insert', '-y', '0'],
      { stdin: input.replace('16253093.77', '12345678901234567890.12') },
    );

    expect(result.exitCode).toBe(0);
    const database = new sqlite.DatabaseSync(databasePath);
    const stored = database
      .prepare('SELECT amount, typeof(amount) AS storage FROM stdin ORDER BY id LIMIT 1')
      .get();
    database.close();
    expect(stored).toEqual({ amount: '12345678901234567890.12', storage: 'text' });
  });

  it('drops invalid records, reports code 3, and never partially validates a row', async () => {
    const invalid = input.replace('20240101', '20240230').replace('0.01', '0.001');
    const result = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '--on-invalid',
        'skip',
        '-y',
        '0',
        '--query',
        'SELECT count(*) AS count FROM stdin',
      ],
      { stdin: invalid },
    );

    expect(result).toEqual({
      exitCode: 3,
      stdout: 'count\n1\n',
      stderr: 'records: read=2 accepted=1 rejected=1\n',
    });
  });

  it('rejects SQLite REAL arguments in exact decimal functions', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '-y',
        '0',
        '--query',
        'SELECT DECIMAL_SUM(CAST(amount AS REAL)) FROM stdin',
      ],
      { stdin: input },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('decimal functions reject SQLite REAL values');

    const integralReal = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '-y',
        '0',
        '--query',
        'SELECT DECIMAL_ROUND(CAST(1 AS REAL), 0) FROM stdin LIMIT 1',
      ],
      { stdin: input },
    );
    expect(integralReal.exitCode).toBe(1);
    expect(integralReal.stderr).toContain('decimal functions reject SQLite REAL values');
  });

  it('collects one SQL reject object with every issue and returns 3', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-sql-rejects-'));
    temporaryDirectories.push(directory);
    const rejects = join(directory, 'rejects.jsonl');
    const invalid = input.replace('20240101', '20240230').replace('0.01', '0.001');
    const result = await runCommand(
      csvsql,
      [
        '--schema',
        schema,
        '--on-invalid',
        'collect',
        '--rejects',
        rejects,
        '-y',
        '0',
        '--query',
        'SELECT count(*) AS count FROM stdin',
      ],
      { cwd: directory, stdin: invalid },
    );

    expect(result).toEqual({
      exitCode: 3,
      stdout: 'count\n1\n',
      stderr: 'records: read=2 accepted=1 rejected=1\n',
    });
    const rejected = JSON.parse((await readFile(rejects, 'utf8')).trim()) as unknown as {
      issues: Array<{ column: string }>;
    };
    expect(rejected.issues.map(({ column }) => column)).toEqual(['issued', 'amount']);
  });
});
