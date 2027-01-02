import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { csvsqlStream } from '@cli/commands/csvsql';

import {
  csvjoin,
  csvjs,
  csvjson,
  csvjsonStream,
  csvlook,
  csvsort,
  csvsql,
  csvstat,
  in2csv,
  in2csvStream,
} from '../../src/api/commands.js';
import { fixturePath, runCommand, runWithStdin } from '../helpers/run-command.js';

const CODES = 'id,code,qty,price\n007,NA,1,"1,000"\n012,PL,2,2.5\n,none,,3\n';
const TEXT = ['--text-columns', 'id,code'];

describe('--text-columns', () => {
  let directory: string;
  let codes: string;

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'simple-csv-types-'));
    codes = join(directory, 'codes.csv');
    await writeFile(codes, CODES);
  });
  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it.each([
    ['buffered', csvjson],
    ['streaming', csvjsonStream],
  ])('keeps codes as written in %s JSON', async (_path, handler) => {
    const result = await runWithStdin(handler, TEXT, CODES);
    expect(result).toEqual({
      exitCode: 0,
      stderr: '',
      stdout:
        '[{"id": "007", "code": "NA", "qty": 1.0, "price": 1000.0}, ' +
        '{"id": "012", "code": "PL", "qty": 2.0, "price": 2.5}, ' +
        '{"id": null, "code": "none", "qty": null, "price": 3.0}]',
    });
  });

  it('keeps empty cells of a text column with --blanks', async () => {
    const result = await runWithStdin(csvjson, [...TEXT, '--blanks', '--stream'], CODES);
    expect(result.stdout.split('\n')[2]).toBe(
      '{"id": "", "code": "none", "qty": "", "price": 3.0}',
    );
  });

  it('accepts column numbers and ranges', async () => {
    const byNumber = await runWithStdin(csvjson, ['--text-columns', '1-2'], CODES);
    const fromZero = await runWithStdin(csvjson, ['--zero', '--text-columns', '0,1'], CODES);
    const byName = await runWithStdin(csvjson, TEXT, CODES);
    expect(byNumber).toEqual(byName);
    expect(fromZero).toEqual(byName);
  });

  it('keeps codes in a rendered table', async () => {
    const result = await runWithStdin(csvlook, TEXT, CODES);
    expect(result.stdout).toBe(
      [
        '| id  | code | qty |   price |',
        '| --- | ---- | --- | ------- |',
        '| 007 | NA   |   1 | 1,000.0 |',
        '| 012 | PL   |   2 |     2.5 |',
        '|     | none |     |     3.0 |',
        '',
      ].join('\n'),
    );
  });

  it('numbers the columns of a table without the line-number column', async () => {
    const byNumber = await runWithStdin(csvlook, ['-l', '--text-columns', '1'], 'code,n\n007,5\n');
    const withoutHeader = await runWithStdin(
      csvlook,
      ['-H', '-l', '--text-columns', 'a'],
      '007,1\n',
    );
    expect(byNumber.stdout).toBe(
      '| line_numbers | code | n |\n| ------------ | ---- | - |\n|            1 | 007  | 5 |\n',
    );
    expect(withoutHeader.stdout).toContain('| 007 |');
  });

  it.each([
    ['streaming', csvjsonStream, []],
    ['buffered', csvjson, ['-S']],
  ])('rejects an unknown column in raw %s JSON', async (_path, handler, extra) => {
    const args = ['--text-columns', 'nope', '-I', '--stream', '-y', '0', ...extra];
    await expect(runWithStdin(handler, args, CODES)).resolves.toMatchObject({
      exitCode: 1,
      stderr: expect.stringContaining("Column 'nope' is invalid.") as string,
    });
  });

  it('sorts a text column as text and a number column as numbers', async () => {
    const input = 'code,qty\n10,10\n9,9\n010,1\n';
    const text = await runWithStdin(csvsort, ['--text-columns', 'code', '-c', 'code'], input);
    const number = await runWithStdin(csvsort, ['--text-columns', 'code', '-c', 'qty'], input);
    expect(text.stdout).toBe('code,qty\n010,1\n10,10\n9,9\n');
    expect(number.stdout).toBe('code,qty\n010,1\n9,9\n10,10\n');
  });

  it('counts only empty cells as nulls in text columns', async () => {
    const result = await runWithStdin(csvstat, [...TEXT, '--nulls'], CODES);
    expect(result.stdout).toBe(
      '  1. id: True\n  2. code: False\n  3. qty: True\n  4. price: False\n',
    );
  });

  it('joins on a code without changing it', async () => {
    const result = await runWithStdin(csvjoin, ['--text-columns', 'id', '-c', 'id', codes, codes]);
    expect(result.stdout).toBe(
      'id,code,qty,price,code2,qty2,price2\n007,,1,1000,,1,1000\n012,PL,2,2.5,PL,2,2.5\n,,,3,,,3\n',
    );
  });

  it.each([
    [[], 'id,a,b\n007,x,q\n'],
    [['--left'], 'id,a,b\n007,x,q\n'],
    [['--right'], 'code,b,a\n7,q,x\n'],
    [['--outer'], 'id,a,code,b\n007,x,7,q\n'],
  ])('joins exact text when one file lists the key as text %j', async (mode, stdout) => {
    const left = join(directory, 'left.csv');
    const right = join(directory, 'right.csv');
    await writeFile(left, 'id,a\n007,x\n');
    await writeFile(right, 'code,b\n007,q\n');
    const args = ['--text-columns', 'id', '-c', 'id,code', ...mode, left, right];
    expect(await runWithStdin(csvjoin, args)).toEqual({ exitCode: 0, stderr: '', stdout });
  });

  it('types SQL columns as text in DDL and in query results', async () => {
    const ddl = await runWithStdin(csvsql, [...TEXT, '--tables', 't', codes]);
    expect(ddl.stdout).toContain('id VARCHAR');
    expect(ddl.stdout).toContain('code VARCHAR NOT NULL');
    for (const handler of [csvsql, csvsqlStream]) {
      const query = "select id, code from codes where code = 'NA'";
      const result = await runWithStdin(handler, [...TEXT, '--query', query, codes]);
      expect(result).toEqual({ exitCode: 0, stderr: '', stdout: 'id,code\n007,NA\n' });
    }
  });

  it('types columns as text in a SQL script', async () => {
    const script = join(directory, 'script.sql');
    await writeFile(script, 'select id, code, qty, typeof(qty) as kind from codes;');
    const result = await runWithStdin(csvsqlStream, [
      ...TEXT,
      '--integers',
      '--query-file',
      script,
      codes,
    ]);
    expect(result.stderr).toBe('');
    expect(result.stdout).toBe(
      'id,code,qty,kind\n007,NA,1,integer\n012,PL,2,integer\n,none,,null\n',
    );
  });

  it.each([
    ['buffered', in2csv],
    ['streaming', in2csvStream],
  ])('keeps codes in %s conversions', async (_path, handler) => {
    const csv = await runWithStdin(handler, [...TEXT, codes]);
    expect(csv.stdout).toBe('id,code,qty,price\n007,NA,1,1000\n012,PL,2,2.5\n,none,,3\n');
    const json = join(directory, 'codes.json');
    await writeFile(json, '[{"id":"007","code":"NA","qty":"01"},{"id":8,"code":null}]');
    const fromJson = await runWithStdin(handler, [...TEXT, json]);
    expect(fromJson.stdout).toBe('id,code,qty\n007,NA,1\n8,,\n');
    const ods = await runWithStdin(handler, [
      '--sheet',
      'Codes',
      '--text-columns',
      'a,b',
      fixturePath('spreadsheet.ods'),
    ]);
    expect(ods.stdout).toBe('a,b\n007,NA\n');
  });

  it.each([
    ['json', csvjson, []],
    ['look', csvlook, []],
    ['sort', csvsort, ['-c', 'qty']],
    ['stat', csvstat, []],
    ['sql', csvsql, ['--query', 'select 1']],
    ['sql stream', csvsqlStream, ['--query', 'select 1']],
    ['in2csv', in2csv, ['-f', 'csv']],
  ])('reports an unknown column in %s', async (_name, handler, args) => {
    const result = await runWithStdin(handler, ['--text-columns', 'nope', ...args], CODES);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Column 'nope' is invalid.");
  });

  it('joins rows with empty keys to each other', async () => {
    const left = join(directory, 'left.csv');
    const right = join(directory, 'right.csv');
    await writeFile(left, 'id,a\n7,x\n,y\n');
    await writeFile(right, 'id,b\n7.0,z\nNA,w\n');
    const result = await runWithStdin(csvjoin, ['-c', 'id', left, right]);
    expect(result.stdout).toBe('id,a,b\n7,x,z\n,y,w\n');
  });

  it('accepts a column that only one of the joined files has', async () => {
    const other = join(directory, 'other.csv');
    await writeFile(other, 'id,zip\n007,00950\n');
    const args = ['-c', 'id', codes, other];
    const result = await runWithStdin(csvjoin, ['--text-columns', 'id,zip', ...args]);
    expect(result.stdout).toBe('id,code,qty,price,zip\n007,,1,1000,00950\n');
    const unknown = await runWithStdin(csvjoin, ['--text-columns', 'nope', ...args]);
    expect(unknown.exitCode).toBe(1);
    expect(unknown.stderr).toContain("Column 'nope' is invalid.");
  });

  it('reads --null-value when the JavaScript console infers types', async () => {
    const path = join(directory, 'nulls.csv');
    await writeFile(path, 'qty,name\nmissing,x\n2.5,y\n');
    const result = await runCommand(csvjs, ['--typed', path, '--null-value', 'missing'], {
      stdin: 'console.log(table.columnTypes)\n.exit\n',
    });
    expect(result.stdout).toContain("[ 'number', 'text' ]");
  });
});

describe('--integers', () => {
  it('writes whole numbers without a fraction in JSON', async () => {
    const input = 'a,b,c,d\n1.0,"1,000",2.5,12345678901234567890\n-3,,1e3,1\n';
    for (const handler of [csvjson, csvjsonStream]) {
      const result = await runWithStdin(handler, ['--integers'], input);
      expect(result.stdout).toBe(
        '[{"a": 1, "b": 1000, "c": 2.5, "d": 12345678901234567890}, ' +
          '{"a": -3, "b": null, "c": 1000, "d": 1}]',
      );
    }
  });

  it('reads a column of only 0 and 1 as numbers', async () => {
    const input = 'flag,answer,empty\n1,yes,\n0,no,\n,,\n';
    for (const handler of [csvjson, csvjsonStream]) {
      const result = await runWithStdin(handler, ['--integers', '--stream'], input);
      expect(result.stdout).toBe(
        '{"flag": 1, "answer": true, "empty": null}\n' +
          '{"flag": 0, "answer": false, "empty": null}\n' +
          '{"flag": null, "answer": null, "empty": null}\n',
      );
    }
    const ddl = await runWithStdin(csvsql, ['--integers', '--tables', 't'], input);
    expect(ddl.stdout).toContain('flag BIGINT');
    expect(ddl.stdout).toContain('answer BOOLEAN');
    expect(ddl.stdout).toContain('empty BOOLEAN');
  });

  it('reads 0 and 1 as numbers in a SQL script', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-integers-'));
    try {
      const data = join(directory, 'data.csv');
      const script = join(directory, 'script.sql');
      await writeFile(data, 'flag,answer,empty\n1,yes,\n0,no,\n');
      await writeFile(script, 'select flag, answer, empty from data');
      const args = ['--integers', '--query-file', script, data];
      const result = await runWithStdin(csvsqlStream, args);
      expect(result.stdout).toBe('flag,answer,empty\n1,1,\n0,0,\n');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });

  it.each([
    ['sqlite', 'INTEGER'],
    ['postgresql', 'BIGINT'],
    ['mysql', 'BIGINT'],
    ['mssql', 'BIGINT'],
    ['oracle', 'NUMBER(19)'],
  ])('creates whole-number columns for %s', async (dialect, type) => {
    const result = await runWithStdin(
      csvsql,
      ['-i', dialect, '--integers', '--tables', 't'],
      'n,d\n2,1.5\n3,2\n',
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(`n ${type} NOT NULL`);
    expect(result.stdout).not.toContain(`d ${type}`);
  });

  it('keeps numbers outside the 64-bit range as decimals', async () => {
    const result = await runWithStdin(
      csvsql,
      ['--integers', '--tables', 't'],
      'n\n9223372036854775807\n9223372036854775808\n',
    );
    expect(result.stdout).toContain('n DECIMAL NOT NULL');
  });

  it('cannot be mixed with a schema', async () => {
    for (const handler of [csvsql, csvsqlStream]) {
      const result = await runWithStdin(handler, ['--integers', '--infer-schema'], 'n\n2\n');
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain(
        'simple-csv-sql: error: --text-columns and --integers cannot be used with schema or --inputs options',
      );
    }
  });
});
