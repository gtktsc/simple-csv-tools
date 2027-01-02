import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import iconv from 'iconv-lite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  csvcut,
  csvcutStream,
  csvformat,
  csvformatStream,
  csvgrep,
  csvgrepStream,
  csvjson,
  csvjsonStream,
  csvsort,
} from '../../src/api/commands.js';
import { runWithStdin } from '../helpers/run-command.js';

const ITEMS = 'id,code,qty\n1,A,10\n2,B,20\n3,C,30\n';

describe.each([
  ['buffered', csvcut],
  ['streaming', csvcutStream],
])('csvcut options (%s)', (_path, handler) => {
  it('renames written columns', async () => {
    const result = await runWithStdin(
      handler,
      ['-c', 'qty,id', '--rename', 'qty=amount', '--rename', '1=key=x'],
      ITEMS,
    );
    expect(result).toEqual({
      exitCode: 0,
      stderr: '',
      stdout: 'amount,key=x\n10,1\n20,2\n30,3\n',
    });
  });

  it('writes a page of rows and keeps the source line numbers', async () => {
    const page = ['-c', 'id', '--offset', '1', '--limit', '1'];
    expect((await runWithStdin(handler, page, ITEMS)).stdout).toBe('id\n2\n');
    expect((await runWithStdin(handler, [...page, '-l'], ITEMS)).stdout).toBe(
      'line_number,id\n2,2\n',
    );
  });

  it.each([
    [['--limit', '0'], 'id,code,qty\n'],
    [['--offset', '9'], 'id,code,qty\n'],
    [['--offset', '2'], 'id,code,qty\n3,C,30\n'],
    [['--limit', '9'], ITEMS],
  ])('handles the edges of a page: %j', async (args, stdout) => {
    expect(await runWithStdin(handler, args, ITEMS)).toEqual({ exitCode: 0, stderr: '', stdout });
  });

  it.each([
    [['--rename', 'code'], 2, 'argument --rename: expected OLD=NEW'],
    [['--rename', 'nope=x'], 1, "Column 'nope' is invalid."],
    [['--rename', '1-2=x'], 2, "argument --rename: '1-2' is more than one column"],
    [['--rename', 'id,code=x'], 2, "argument --rename: 'id,code' is more than one column"],
    [['-c', 'id', '--rename', 'code=x'], 1, "Column 'code' is in --rename but not written."],
    [['--limit', '-1'], 2, 'argument --limit: expected 0 or a positive number, got -1'],
    [['--offset', '-2'], 2, 'argument --offset: expected 0 or a positive number, got -2'],
  ])('rejects %j', async (args, exitCode, message) => {
    const result = await runWithStdin(handler, args, ITEMS);
    expect(result.exitCode).toBe(exitCode);
    expect(result.stderr).toContain(message);
  });
});

describe('csvsort --descending', () => {
  const input = 'team,score\nb,1\na,2\na,10\na,\n';

  it('reverses only the named columns and keeps empty cells last', async () => {
    const result = await runWithStdin(
      csvsort,
      ['-c', 'team,score', '--descending', 'score'],
      input,
    );
    expect(result.stdout).toBe('team,score\na,10\na,2\na,\nb,1\n');
  });

  it('must name a column that is sorted', async () => {
    const result = await runWithStdin(csvsort, ['-c', 'team', '--descending', 'score'], input);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('score');
  });

  it('cannot be combined with --reverse', async () => {
    const result = await runWithStdin(csvsort, ['-r', '--descending', 'team'], input);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('simple-csv-sort: error: ');
  });
});

describe.each([
  ['buffered', csvgrep],
  ['streaming', csvgrepStream],
])('csvgrep --ignore-case (%s)', (_path, handler) => {
  const input = 'name\nAda\nADAM\nbob\nŁukasz\n';

  it.each([
    [['-m', 'ada'], 'name\nAda\nADAM\n'],
    [['-r', '^ada$'], 'name\nAda\n'],
    [['-r', '^ł'], 'name\nŁukasz\n'],
    [['-i', '-m', 'ADA'], 'name\nbob\nŁukasz\n'],
  ])('matches %j', async (args, stdout) => {
    const result = await runWithStdin(handler, ['-c', 'name', '--ignore-case', ...args], input);
    expect(result).toEqual({ exitCode: 0, stderr: '', stdout });
  });

  it('accepts patterns with characters escaped for no reason', async () => {
    const result = await runWithStdin(
      handler,
      ['-c', 'mail', '--ignore-case', '-r', 'A\\-B\\@'],
      'mail\na-b@x\n',
    );
    expect(result).toEqual({ exitCode: 0, stderr: '', stdout: 'mail\na-b@x\n' });
  });

  it('ignores the letter case of lines in a match file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-grep-'));
    try {
      const path = join(directory, 'names.txt');
      await writeFile(path, 'ADA\nBOB\n');
      const result = await runWithStdin(
        handler,
        ['-c', 'name', '--ignore-case', '-f', path],
        input,
      );
      expect(result.stdout).toBe('name\nAda\nbob\n');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});

describe.each([
  ['buffered', csvformat],
  ['streaming', csvformatStream],
])('csvformat options (%s)', (_path, handler) => {
  it('escapes cells that a spreadsheet would run', async () => {
    const input = 'a,b\n=1+1,-5\n@x,+48 600\n-cmd,"1,5"\n';
    const plain = await runWithStdin(handler, ['--escape-formulas'], input);
    expect(plain.stdout).toBe("a,b\n'=1+1,-5\n'@x,'+48 600\n'-cmd,\"1,5\"\n");
    const quoted = await runWithStdin(handler, ['--escape-formulas', '-U', '1'], input);
    expect(quoted.stdout).toContain('"\'=1+1","-5"');
    const typed = await runWithStdin(handler, ['--escape-formulas', '-U', '2'], 'a,b\n@x,-5\n');
    expect(typed.stdout).toBe('"a","b"\n"\'@x",-5\n');
  });

  it('swaps rows and columns', async () => {
    const result = await runWithStdin(handler, ['--transpose'], 'id,a\n1,x\n2\n');
    expect(result).toEqual({ exitCode: 0, stderr: '', stdout: 'id,1,2\na,x,\n' });
  });

  it('leaves out the header before it swaps rows and columns', async () => {
    const result = await runWithStdin(handler, ['--transpose', '-E'], 'id,a\n1,x\n2,y\n');
    expect(result.stdout).toBe('1,2\nx,y\n');
    const quoted = await runWithStdin(
      handler,
      ['--transpose', '-E', '-U', '2'],
      'id,a\n1,x\n2,3\n',
    );
    expect(quoted).toEqual({ exitCode: 0, stderr: '', stdout: '"1",2\n"x",3\n' });
    expect((await runWithStdin(handler, ['--transpose'], '')).stdout.trim()).toBe('');
  });
});

describe('abbreviated options', () => {
  it.each([
    [csvjson, ['--in', '2'], ITEMS, '[\n  {'],
    [csvformat, ['--escape', '|'], ITEMS, 'id,code,qty\n'],
    [csvcut, ['--li'], ITEMS, 'line_number,id'],
  ])(
    'keep the meaning they had before newer options: %o %j',
    async (handler, args, input, start) => {
      const result = await runWithStdin(handler, args, input);
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(result.stdout.startsWith(start)).toBe(true);
    },
  );

  it('reach a newer option that no older one matches', async () => {
    const result = await runWithStdin(csvcut, ['--ren', 'id=key'], ITEMS);
    expect(result.stdout.split('\n')[0]).toBe('key,code,qty');
  });

  it('are refused when two options of the same age match', async () => {
    const result = await runWithStdin(csvjson, ['--no', '2'], ITEMS);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('ambiguous option: --no could match');
  });
});

describe('skipped lines on standard input', () => {
  it.each([
    [csvsort, 'id,name\n1,a\n2,b\n'],
    [csvjson, '[{"id": 1.0, "name": "a"}, {"id": 2.0, "name": "b"}]'],
  ])('do not decide the delimiter: %o', async (handler, stdout) => {
    const result = await runWithStdin(handler, ['-K1'], '# exported by tool\nid;name\n1;a\n2;b\n');
    expect(result).toEqual({ exitCode: 0, stderr: '', stdout });
  });
});

describe('mistyped options', () => {
  it.each([
    ['--delimeter', '--delimiter'],
    ['--colums', '--columns'],
    ['--ouput', '--output'],
  ])('suggests the option closest to %s', async (typed, suggested) => {
    const result = await runWithStdin(csvcut, [`${typed}=x`], ITEMS);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(`unrecognized arguments: ${typed}=x`);
    expect(result.stderr).toMatch(new RegExp(`\\nDid you mean ${suggested}\\?\\n$`));
  });

  it('stays silent when nothing is close', async () => {
    const result = await runWithStdin(csvcut, ['--something-else'], ITEMS);
    expect(result.stderr).not.toContain('Did you mean');
  });
});

describe('UTF-16 input', () => {
  let directory: string;
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'simple-csv-utf16-'));
  });
  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it.each(['utf-16le', 'utf-16be'])('reads a %s file with a byte order mark', async (encoding) => {
    const path = join(directory, `${encoding}.csv`);
    await writeFile(path, iconv.encode('imię;b\nŻółć;x\n', encoding, { addBOM: true }));
    for (const handler of [csvcut, csvcutStream]) {
      const result = await runWithStdin(handler, ['-d', ';', '-c', 'imię', path]);
      expect(result).toEqual({ exitCode: 0, stderr: '', stdout: 'imię\nŻółć\n' });
    }
    for (const handler of [csvjson, csvjsonStream]) {
      const result = await runWithStdin(handler, [path]);
      expect(result.stdout).toBe('[{"imię": "Żółć", "b": "x"}]');
    }
  });

  it('keeps an encoding that is set', async () => {
    const path = join(directory, 'strict.csv');
    await writeFile(path, iconv.encode('a\n1\n', 'utf-16le', { addBOM: true }));
    const result = await runWithStdin(csvcutStream, ['-e', 'utf-8', path]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('is not "utf-8" encoded');
  });
});
