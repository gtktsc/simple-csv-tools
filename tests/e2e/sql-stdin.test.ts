import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const binary = resolve(import.meta.dirname, '../../dist/bin/csvsql.js');
const directories: string[] = [];
const queryArgs = [
  '--infer-schema',
  '--tables',
  'people',
  '--query',
  'SELECT name FROM people',
  '-d',
  ',',
];

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'simple-csv-sql-stdin-'));
  directories.push(path);
  return path;
};

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

const execute = (cwd: string, args: string[], input: Buffer, encoding = 'latin1') =>
  spawnSync(process.execPath, [binary, ...args], {
    cwd,
    env: { ...process.env, SIMPLE_CSV_TOOLS_ENCODING: encoding },
    input,
    encoding: 'utf8',
    timeout: 5_000,
  });

describe('SQL workflow process stdin', () => {
  it('treats omitted and explicit stdin identically with an environment encoding', async () => {
    const cwd = await directory();
    const input = Buffer.from('name\né\n', 'latin1');
    const omitted = execute(cwd, queryArgs, input);
    const explicit = execute(cwd, [...queryArgs, '-'], input);
    for (const result of [omitted, explicit]) {
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(0);
      expect(result.stdout).toBe('name\né\n');
      expect(result.stderr).toBe('records: read=1 accepted=1 rejected=0\n');
    }
  });

  it('gives explicit encoding precedence and preserves a UTF-16 BOM', async () => {
    const result = execute(
      await directory(),
      [...queryArgs, '-e', 'utf-16le', '-'],
      Buffer.from('\uFEFFname\né€🙂\n', 'utf16le'),
      'ascii',
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('name\né€🙂\n');
  });

  it('rejects invalid raw stdin without replacement characters', async () => {
    const result = execute(
      await directory(),
      [...queryArgs, '-'],
      Buffer.from([0x6e, 0x0a, 0xff]),
      'utf-8-sig',
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('Your file is not "utf-8-sig" encoded.');
  });

  it('preserves positional order when a script combines files and stdin', async () => {
    const cwd = await directory();
    const script = join(cwd, 'report.sql');
    await writeFile(join(cwd, 'before.csv'), Buffer.from('name\nà\n', 'latin1'));
    await writeFile(join(cwd, 'after.csv'), Buffer.from('name\nç\n', 'latin1'));
    await writeFile(script, 'CREATE TABLE result AS SELECT name FROM people ORDER BY rowid;');
    const result = execute(
      cwd,
      [
        'before.csv',
        '-',
        'after.csv',
        '--infer-schema',
        '--tables',
        'people',
        '-d',
        ',',
        '--script',
        script,
        '--result',
        'result=-',
        '--execution-manifest',
        'execution.json',
      ],
      Buffer.from('name\né\n', 'latin1'),
    );
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('name\nà\né\nç\n');
    expect(result.stderr).toBe('records: read=3 accepted=3 rejected=0\n');
  });
});
