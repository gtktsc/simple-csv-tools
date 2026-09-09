import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createTableStatement,
  defaultTableName,
  qualifiedTableName,
  quoteIdent,
  sqlValue,
  validateCsvsqlArgs,
} from '@cli/commands/csvsql/generation';
import { executeCsvsqlQueries, readCsvsqlQueries } from '@cli/commands/csvsql/query';
import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import type { QueryTable, SqlColumnType } from '@csv-types/csvsql';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const args = (overrides: Partial<CsvsqlArgs> = {}): CsvsqlArgs => ({
  _: [],
  sqlDelimiter: ';',
  minColLen: 1,
  colLenMultiplier: 1,
  noConstraints: false,
  ...overrides,
});

const table = (
  headers: string[],
  rows: string[][],
  columnTypes: SqlColumnType[],
  name = 'lines',
): QueryTable => ({
  name,
  table: { headers, rows },
  columnTypes,
  decimalScales: new Map(),
});

describe('csvsql SQL generation', () => {
  it('reports every invalid option combination', () => {
    const invalid: Array<[Partial<CsvsqlArgs>, string]> = [
      [{ dialect: 'sqlite', db: 'x' }, '--dialect option'],
      [{ dialect: 'sqlite', query: 'SELECT 1' }, '--dialect option'],
      [{ noCreate: true }, '--no-create option'],
      [{ createIfNotExists: true }, '--create-if-not-exists option'],
      [{ overwrite: true }, '--overwrite option'],
      [{ overwrite: true, noCreate: true, insert: true }, '--overwrite option'],
      [{ beforeInsert: 'SELECT 1' }, '--before-insert option'],
      [{ afterInsert: 'SELECT 1' }, '--after-insert option'],
      [{ chunkSize: 1 }, '--chunk-size option'],
      [{ noCreate: true, createIfNotExists: true, insert: true }, 'mutually exclusive'],
    ];
    for (const [overrides, message] of invalid) {
      expect(validateCsvsqlArgs(args(overrides))).toMatchObject({ exitCode: 2, stdout: '' });
      expect(validateCsvsqlArgs(args(overrides))?.stderr).toContain(message);
    }
    expect(validateCsvsqlArgs(args())).toBeUndefined();
  });

  it('normalizes default, qualified, quoted, reserved, and dialect identifiers', () => {
    expect(defaultTableName(undefined)).toBe('stdin');
    expect(defaultTableName('-')).toBe('stdin');
    expect(defaultTableName('/tmp/my file.csv')).toBe('my_file');
    expect(quoteIdent('plain')).toBe('plain');
    expect(quoteIdent('select')).toBe('"select"');
    expect(quoteIdent('CamelCase')).toBe('"CamelCase"');
    expect(quoteIdent('a`b', args({ dialect: 'mysql' }))).toBe('`a``b`');
    expect(quoteIdent('a]b', args({ dialect: 'mssql' }))).toBe('[a]]b]');
    expect(quoteIdent('a"b')).toBe('"a""b"');
    expect(qualifiedTableName('lines', args({ dbSchema: 'report' }))).toBe('report.lines');
    expect(qualifiedTableName('lines', args())).toBe('lines');
  });

  it('compiles every logical type for SQLite and PostgreSQL', () => {
    const headers = [
      'integer',
      'decimal',
      'number',
      'flag',
      'date',
      'duration',
      'datetime',
      'text',
    ];
    const rows = [['1', '1.20', '2.5', 'True', '2024-01-01', '1:30', '2024-01-01T12:00:00', 'x']];
    const types: SqlColumnType[] = [
      'integer',
      'decimal',
      'number',
      'boolean',
      'date',
      'timedelta',
      'datetime',
      'text',
    ];
    const sqlite = createTableStatement(
      'lines',
      headers,
      rows,
      args({ dialect: 'sqlite' }),
      types,
      new Map([[1, 2]]),
    );
    expect(sqlite).toContain('integer INTEGER NOT NULL');
    expect(sqlite).toContain('decimal TEXT NOT NULL');
    expect(sqlite).toContain('number FLOAT NOT NULL');
    expect(sqlite).toContain('datetime TIMESTAMP');

    const postgres = createTableStatement(
      'lines',
      headers,
      rows,
      args({ dialect: 'postgresql', createIfNotExists: true }),
      types,
      new Map([[1, 2]]),
    );
    expect(postgres).toContain('CREATE TABLE IF NOT EXISTS lines');
    expect(postgres).toContain('decimal DECIMAL(38, 2) NOT NULL');
    expect(postgres).toContain('duration INTERVAL NOT NULL');
    expect(postgres).toContain('datetime TIMESTAMP WITHOUT TIME ZONE');
  });

  it('compiles MySQL sizing, nullability, booleans, and constraint failures', () => {
    const mysql = args({ dialect: 'mysql', db: 'mysql://x', minColLen: 5, colLenMultiplier: 2 });
    const statement = createTableStatement(
      'lines',
      ['value', 'flag', 'when'],
      [['abc', 'True', '2024-01-01T00:00:00']],
      mysql,
      ['text', 'boolean', 'datetime'],
    );
    expect(statement).toContain('value VARCHAR(6) NOT NULL');
    expect(statement).toContain('flag BOOL NOT NULL');
    expect(statement).toContain('`when` TIMESTAMP NULL');

    expect(
      createTableStatement('lines', ['value'], [['x'.repeat(21_845)]], mysql, ['text']),
    ).toContain('value TEXT NOT NULL');
    expect(() =>
      createTableStatement(
        'lines',
        ['value'],
        [['x']],
        args({ dialect: 'mysql', noConstraints: true }),
        ['text'],
      ),
    ).toThrow('VARCHAR requires a length');
  });

  it('compiles MSSQL, Oracle, unique, missing, and nullable columns', () => {
    const mssql = createTableStatement(
      'lines',
      ['number', 'flag', 'text'],
      [['1.20', 'False']],
      args({ dialect: 'mssql', uniqueConstraint: 'number,text' }),
      ['number', 'boolean', 'text'],
    );
    expect(mssql).toContain('number DECIMAL(38, 1) NOT NULL');
    expect(mssql).toContain('flag BIT NOT NULL');
    expect(mssql).toContain('text VARCHAR(max) NULL');
    expect(mssql).toContain('UNIQUE (number, text)');

    const oracle = createTableStatement(
      'lines',
      ['duration', 'number'],
      [['1:00', '1e-3']],
      args({ dialect: 'oracle', noConstraints: true }),
      ['timedelta', 'number'],
    );
    expect(oracle).toContain('duration INTERVAL DAY TO SECOND');
    expect(oracle).toContain('"number" DECIMAL');

    const defensiveNumberScales = createTableStatement(
      'lines',
      ['empty', 'unrecognized'],
      [
        ['', '$1'],
        ['1.2', '2.0'],
      ],
      args({ dialect: 'mssql' }),
      ['number', 'number'],
    );
    expect(defensiveNumberScales).toContain('empty DECIMAL(38, 1) NULL');
    expect(defensiveNumberScales).toContain('unrecognized DECIMAL(38, 0) NOT NULL');

    expect(() =>
      createTableStatement('lines', ['id'], [['1']], args({ uniqueConstraint: 'missing' }), [
        'integer',
      ]),
    ).toThrow("no column named 'missing'");
  });

  it('serializes missing, null, booleans, numbers, decimals, dates, and quoted text', () => {
    expect(sqlValue('', args(), 'text', true)).toBe('NULL');
    expect(sqlValue('', args(), 'text')).toBe('NULL');
    expect(sqlValue('', args(), 'boolean')).toBe('NULL');
    expect(sqlValue('True', args(), 'boolean')).toBe('TRUE');
    expect(sqlValue('False', args({ dialect: 'mssql' }), 'boolean')).toBe('0');
    expect(sqlValue('True', args({ dialect: 'mssql' }), 'boolean')).toBe('1');
    expect(sqlValue('12', args(), 'integer')).toBe('12');
    expect(sqlValue('1.20', args({ dialect: 'sqlite' }), 'decimal')).toBe("'1.20'");
    expect(sqlValue("1'2", args({ dialect: 'sqlite' }), 'decimal')).toBe("'1''2'");
    expect(sqlValue('1.20', args({ dialect: 'postgresql' }), 'decimal')).toBe('1.20');
    expect(sqlValue('1,5', args({ locale: 'de_DE' }), 'number')).toBe('1.5');
    expect(sqlValue('2024-01-01', args({ dialect: 'oracle' }), 'date')).toBe("DATE '2024-01-01'");
    expect(sqlValue('2024-01-01T12:30:00', args({ dialect: 'oracle' }), 'datetime')).toBe(
      "TIMESTAMP '2024-01-01 12:30:00'",
    );
    expect(sqlValue('not-a-date', args({ dialect: 'oracle' }), 'date')).toBe("'not-a-date'");
    expect(sqlValue("O'Reilly", args(), 'text')).toBe("'O''Reilly'");
  });
});

describe('csvsql query fallback', () => {
  it('loads inline, relative-file, array, delimited, and empty queries', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csvsql-query-'));
    directories.push(directory);
    await writeFile(join(directory, 'query.sql'), 'SELECT 2; ; SELECT 3');

    expect(readCsvsqlQueries(args(), directory)).toEqual([]);
    expect(readCsvsqlQueries(args({ query: 'SELECT 1' }), directory)).toEqual(['SELECT 1']);
    expect(readCsvsqlQueries(args({ query: 'query.sql' }), directory)).toEqual([
      'SELECT 2',
      'SELECT 3',
    ]);
    expect(readCsvsqlQueries(args({ query: ['SELECT 4;', '', 'SELECT 5'] }), directory)).toEqual([
      'SELECT 4',
      'SELECT 5',
    ]);
  });

  it('executes literal, invalid, empty-table, and count selections', () => {
    expect(executeCsvsqlQueries([], args({ query: 'SELECT 1 AS one' }), process.cwd())).toBe(
      'one\n1\n',
    );
    expect(executeCsvsqlQueries([], args({ query: 'nonsense' }), process.cwd())).toBe('\n');
    expect(executeCsvsqlQueries([], args({ query: 'SELECT * FROM missing' }), process.cwd())).toBe(
      '\n',
    );
    const lines = table(['id'], [['1'], ['2']], ['integer']);
    expect(
      executeCsvsqlQueries(
        [lines],
        args({ query: 'SELECT count(*) AS total FROM lines' }),
        process.cwd(),
      ),
    ).toBe('total\n2\n');
    expect(
      executeCsvsqlQueries([lines], args({ query: 'SELECT count(*) FROM lines' }), process.cwd()),
    ).toBe('count_1\n2\n');
  });

  it('selects all and named columns while formatting every logical type', () => {
    const lines = table(
      ['number', 'integer', 'decimal', 'flag', 'datetime', 'text', 'missing'],
      [['1', '2', '3.40', 'True', '2024-01-01T12:00:00', 'x']],
      ['number', 'integer', 'decimal', 'boolean', 'datetime', 'text', 'text'],
    );
    const all = executeCsvsqlQueries(
      [lines],
      args({ query: 'SELECT * FROM lines', addBom: true }),
      process.cwd(),
    );
    expect(all).toBe(
      '\uFEFFnumber,integer,decimal,flag,datetime,text,missing\n1.0,2,3.40,1,2024-01-01 12:00:00,x,\n',
    );
    expect(
      executeCsvsqlQueries(
        [lines],
        args({ query: 'SELECT text,unknown FROM lines' }),
        process.cwd(),
      ),
    ).toBe('text,\nx,\n');
  });

  it('evaluates number, integer, decimal, boolean, null, text, and permissive where clauses', () => {
    const lines = table(
      ['number', 'integer', 'decimal', 'flag', 'nullable', 'text'],
      [
        ['1.5', '2', '3.40', 'True', '', 'x'],
        ['2.5', '3', '4.50', 'False', 'value', 'y'],
      ],
      ['number', 'integer', 'decimal', 'boolean', 'text', 'text'],
    );
    const queries = [
      ['number = 1.5', '1.5'],
      ['integer = 2', ''],
      ["decimal = '3.40'", '1.5'],
      ['flag = true', '1.5'],
      ['nullable = null', '1.5'],
      ['text = "y"', '2.5'],
      ['not an equality', '1.5\n2.5'],
    ];
    for (const [where, values] of queries) {
      const output = executeCsvsqlQueries(
        [lines],
        args({ query: `SELECT number FROM lines WHERE ${where}` }),
        process.cwd(),
      );
      expect(output.trim().split('\n').slice(1).join('\n'), where).toBe(values);
    }
  });
});
