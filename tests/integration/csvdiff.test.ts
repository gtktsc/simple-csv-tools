import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { csvdiff } from '../../src/api/commands.js';
import { fixturePath, runWithStdin } from '../helpers/run-command.js';

const BEFORE = fixturePath('diff_before.csv');
const AFTER = fixturePath('diff_after.csv');

describe('csvdiff', () => {
  let directory: string;
  const file = async (name: string, text: string): Promise<string> => {
    const path = join(directory, name);
    await writeFile(path, text);
    return path;
  };

  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'simple-csv-diff-'));
  });
  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('lists columns, rows, and cells that differ', async () => {
    const result = await runWithStdin(csvdiff, ['-c', 'id', BEFORE, AFTER]);
    expect(result).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: [
        'change,id,column,before,after',
        'column-removed,,city,,',
        'column-added,,mail,,',
        'removed,2,name,Bob,',
        'removed,2,city,Paris,',
        'removed,2,age,30,',
        'changed,1,age,20,21',
        'added,4,age,,40',
        'added,4,name,,Dan',
        '',
      ].join('\n'),
    });
  });

  it('reads one of the files from standard input', async () => {
    const result = await runWithStdin(
      csvdiff,
      ['-c', 'id', '-', BEFORE],
      'id,name,city,age\n1,Ann,Rome,20\n2,Bob,Paris,30\n3,Cid,Oslo,5\n',
    );
    expect(result.stdout).toBe('change,id,column,before,after\nchanged,3,age,5,\n');
  });

  it('finds no difference between a file and the same text on standard input', async () => {
    const multiline = 'id,name\r\n1,"a\r\nb"\r\n';
    const path = await file('multiline.csv', multiline);
    expect(await runWithStdin(csvdiff, ['--exit-code', path, '-'], multiline)).toMatchObject({
      exitCode: 0,
      stdout: 'change,id,name\n',
    });
    const commented = '# exported by tool\nid;name\n1;a\n2;b\n';
    const other = await file('commented.csv', commented);
    expect(await runWithStdin(csvdiff, ['-K1', '-c', 'id', '-', other], commented)).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: 'change,id,column,before,after\n',
    });
  });

  it('compares whole rows without a key', async () => {
    const before = await file('rows-a.csv', 'id,n\n1,a\n1,a\n2,b\n');
    const after = await file('rows-b.csv', 'n,id\na,1\nc,3\n');
    const result = await runWithStdin(csvdiff, [before, after]);
    expect(result.stdout).toBe('change,id,n\nremoved,1,a\nremoved,2,b\nadded,3,c\n');
  });

  it('uses several key columns and keeps rows that have only a key', async () => {
    const before = await file('keys-a.csv', 'a,b,v\n1,1,x\n1,2,\n');
    const after = await file('keys-b.csv', 'a,b,v\n1,1,y\n');
    const result = await runWithStdin(csvdiff, ['-c', 'a,b', before, after]);
    expect(result.stdout).toBe(
      'change,a,b,column,before,after\nremoved,1,2,,,\nchanged,1,1,v,x,y\n',
    );
  });

  it('reports differences in the exit status on request', async () => {
    const different = await runWithStdin(csvdiff, ['--exit-code', '-c', 'id', BEFORE, AFTER]);
    const equal = await runWithStdin(csvdiff, ['--exit-code', '-c', 'id', BEFORE, BEFORE]);
    expect(different.exitCode).toBe(3);
    expect(equal).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: 'change,id,column,before,after\n',
    });
  });

  it('warns once when the delimiter is not clear in either file', async () => {
    const before = await file('odd-a.csv', 'a;b\n1\n');
    const after = await file('odd-b.csv', 'a;b\n1\n');
    const result = await runWithStdin(csvdiff, [before, after]);
    expect(result.stderr.match(/could not detect the delimiter/g)).toHaveLength(1);
  });

  it('reads input without a header', async () => {
    const before = await file('bare-a.csv', '1,a\n2,b\n');
    const after = await file('bare-b.csv', '1,a\n2,c\n');
    const result = await runWithStdin(csvdiff, ['-H', '-c', 'a', before, after]);
    expect(result.stdout).toBe('change,a,column,before,after\nchanged,2,b,b,c\n');
  });

  it.each([
    [[BEFORE], 2, 'Two input files are required'],
    [['-', '-'], 2, 'Only one of the input files can be standard input.'],
    [['-l', '-n', '-x', BEFORE, AFTER], 2, 'unrecognized arguments: -l -n -x'],
    [[BEFORE, AFTER], 1, 'The tables have different columns'],
    [['-c', 'city', BEFORE, AFTER], 1, 'city'],
    [['-c', 'nope', BEFORE, AFTER], 1, "Column 'nope' is invalid."],
  ])('rejects %j', async (args, exitCode, message) => {
    const result = await runWithStdin(csvdiff, args, 'id\n1\n');
    expect(result.exitCode).toBe(exitCode);
    expect(result.stderr).toContain(message);
  });

  it('rejects a repeated key', async () => {
    const before = await file('repeat.csv', 'id,n\n1,a\n1,b\n');
    const result = await runWithStdin(csvdiff, ['-c', 'id', before, before]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('The first table repeats the key: 1');
  });
});
