import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { loadNodeSqlite } from '@adapters/sql/sqlite';
import { csvsql } from '@cli/commands/csvsql';

import { runCommand } from '../helpers/run-command.js';

describe('csvsql database workflow', () => {
  it('executes SQLite inserts and queries on one connection', async () => {
    const result = await runCommand(
      csvsql,
      ['--db', 'sqlite:///:memory:', '--insert', '--query', 'select * from stdin'],
      { stdin: 'a,b,c\n1,2,3\n' },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'a,b,c\n1,2.0,3.0\n',
      stderr: '',
    });
  });

  it('rolls back SQLite DDL and rows after a late insert error', async () => {
    const sqlite = await loadNodeSqlite();
    if (!sqlite) throw new Error('node:sqlite is not available');
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-rollback-'));
    const databasePath = join(directory, 'rollback.db');
    try {
      const result = await runCommand(
        csvsql,
        ['--db', `sqlite:///${databasePath}`, '--insert', '--unique-constraint', 'id'],
        { stdin: 'id,value\n1,a\n1,b\n' },
      );
      expect(result.exitCode).toBe(1);

      const database = new sqlite.DatabaseSync(databasePath);
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'stdin'")
        .all();
      database.close();
      expect(tables).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it.each([
    { name: 'mixed values with inference', flags: [] },
    { name: 'every column with --no-inference', flags: ['--no-inference'] },
  ])('inserts text cells unchanged: $name', async ({ flags }) => {
    const sqlite = await loadNodeSqlite();
    if (!sqlite) throw new Error('node:sqlite is not available');
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-text-'));
    const databasePath = join(directory, 'text.db');
    try {
      const result = await runCommand(
        csvsql,
        ['--db', `sqlite:///${databasePath}`, '--insert', '-y', '0', ...flags],
        { stdin: "code,price\n007,49.90\nTRUE,n/a\nO'Neil,on request\n" },
      );
      expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });

      const database = new sqlite.DatabaseSync(databasePath);
      const rows = database.prepare('SELECT code, price FROM stdin').all();
      database.close();
      expect(rows).toEqual([
        { code: '007', price: '49.90' },
        { code: 'TRUE', price: null },
        { code: "O'Neil", price: 'on request' },
      ]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('creates an empty table when --db is used without --insert', async () => {
    const sqlite = await loadNodeSqlite();
    if (!sqlite) throw new Error('node:sqlite is not available');
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-create-only-'));
    const databasePath = join(directory, 'create-only.db');
    try {
      const result = await runCommand(csvsql, ['--db', `sqlite:///${databasePath}`], {
        stdin: 'id,value\n1,a\n',
      });
      expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });

      const database = new sqlite.DatabaseSync(databasePath);
      const rows = database.prepare('SELECT count(*) AS count FROM stdin').get() as {
        count: number;
      };
      database.close();
      expect(rows.count).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('executes multiple in-memory queries and formats typed and expression cells', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--add-bom',
        '--query',
        'UPDATE stdin SET amount = 20 WHERE amount = 10; SELECT amount, flag, stamp, NULL AS missing, CAST(note AS BLOB) AS payload, amount + 0 AS expression FROM stdin',
      ],
      {
        stdin: 'amount,flag,stamp,note\n10,true,2024-01-02T03:04:05,hello\n',
      },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        '\uFEFFamount,flag,stamp,missing,payload,expression\n20.0,1,2024-01-02 03:04:05,,hello,20\n',
      stderr: '',
    });
  });

  it('preserves SQLite storage-class changes made by earlier statements', async () => {
    const result = await runCommand(
      csvsql,
      ['--query', "UPDATE stdin SET a = 'foo', b = 'bar'; SELECT * FROM stdin"],
      {
        stdin: 'a,b\n1,2\n',
      },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'a,b\nfoo,bar\n',
      stderr: '',
    });
  });

  it('formats SQLite REAL query results consistently', async () => {
    const result = await runCommand(csvsql, ['-y', '0', '--query', 'SELECT * FROM stdin'], {
      stdin: 'n\n1e20\n',
    });

    expect(result).toEqual({ exitCode: 0, stdout: 'n\n1e+20\n', stderr: '' });
  });

  it('runs a final SQLite statement without emitting a result set', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--db',
        'sqlite:///:memory:',
        '--insert',
        '--query',
        'SELECT a FROM stdin; UPDATE stdin SET a = 0',
      ],
      { stdin: 'a,b\n1,2\n' },
    );

    expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });

  it('serializes SQLite database NULL, binary, and decimal cells with a BOM', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--db',
        'sqlite:///:memory:',
        '--insert',
        '--add-bom',
        '-y',
        '0',
        '--query',
        "SELECT a, NULL AS missing, CAST('x' AS BLOB) AS payload FROM stdin",
      ],
      { stdin: 'a\n2\n' },
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: '\uFEFFa,missing,payload\n2.0,,x\n',
      stderr: '',
    });
  });

  it('rolls back a SQLite query workflow after a late query error', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--db',
        'sqlite:///:memory:',
        '--insert',
        '--query',
        'SELECT a FROM stdin; SELECT * FROM missing',
      ],
      { stdin: 'a\n1\n' },
    );

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('no such table: missing');
    expect(result.stderr).toContain('[SQL: SELECT * FROM missing]');
  });

  it('overwrites a SQLite table and runs custom-delimited hooks atomically', async () => {
    const sqlite = await loadNodeSqlite();
    if (!sqlite) throw new Error('node:sqlite is not available');
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-overwrite-'));
    const databasePath = join(directory, 'overwrite.db');
    try {
      await runCommand(csvsql, ['--db', `sqlite:///${databasePath}`, '--insert'], {
        stdin: 'id,value\n1,old\n',
      });

      const result = await runCommand(
        csvsql,
        [
          '--db',
          `sqlite:///${databasePath}`,
          '--insert',
          '--overwrite',
          '--sql-delimiter',
          '|',
          '--before-insert',
          "CREATE TABLE marker (value TEXT)|INSERT INTO marker VALUES ('before')",
          '--after-insert',
          "UPDATE stdin SET value = 'after'",
        ],
        { stdin: 'id,value\n2,new\n' },
      );
      expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });

      const database = new sqlite.DatabaseSync(databasePath);
      const rows = database.prepare('SELECT id, value FROM stdin').all();
      const markers = database.prepare('SELECT value FROM marker').all();
      database.close();
      expect(rows).toEqual([{ id: 2, value: 'after' }]);
      expect(markers).toEqual([{ value: 'before' }]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
