import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvstackStream } from '@cli/commands/csvstack';
import { collectCliStreamResult } from '@cli/run';

import { fixturePath } from '../helpers/run-command.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true })),
  );
});

const context = (stdin: string) => ({ cwd: process.cwd(), env: {}, stdin });
const schemaArgs = ['--schema', fixturePath('lines.schema.json')];
const input = [
  'IDENTFAK,DATA_WYST,ZAPLATAB,ILOSC',
  '01,20240229,16253093.77,1.2',
  '02,20230229,1.234,bad',
  '03,20240101,2,3',
  '',
].join('\n');

describe('csvstack schema records', () => {
  it('fails closed on the first invalid record and reports exact counters', async () => {
    const result = await collectCliStreamResult(csvstackStream(schemaArgs, context(input)));

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('01,2024-02-29,16253093.77,1.20000,');
    expect(result.stderr).toContain('<stdin>:3: invalid record');
    expect(result.stderr).toContain('records: read=2 accepted=1 rejected=1');
  });

  it('skips complete invalid records and returns 3 unless explicitly allowed', async () => {
    const rejected = await collectCliStreamResult(
      csvstackStream([...schemaArgs, '--on-invalid', 'skip'], context(input)),
    );
    expect(rejected.exitCode).toBe(3);
    expect(rejected.stdout).toBe(
      'IDENTFAK,DATA_WYST,ZAPLATAB,ILOSC,OPTIONAL\n01,2024-02-29,16253093.77,1.20000,\n03,2024-01-01,2.00,3.00000,\n',
    );
    expect(rejected.stderr).toBe('records: read=3 accepted=2 rejected=1\n');

    const allowed = await collectCliStreamResult(
      csvstackStream([...schemaArgs, '--on-invalid', 'skip', '--allow-invalid'], context(input)),
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stderr).toBe(rejected.stderr);
  });

  it('collects one JSONL object with all issues and publishes rejects atomically', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-rejects-'));
    temporaryDirectories.push(directory);
    const rejects = join(directory, 'nested', 'rejects.jsonl');
    const result = await collectCliStreamResult(
      csvstackStream([...schemaArgs, '--on-invalid', 'collect', '--rejects', rejects], {
        ...context(input),
        outputOptions: { force: false, mkdir: true },
      }),
    );

    expect(result.exitCode).toBe(3);
    const lines = (await readFile(rejects, 'utf8'))
      .trim()
      .split('\n')
      .map(
        (line) =>
          JSON.parse(line) as unknown as {
            source: string;
            line: number;
            metadata: Record<string, string>;
            issues: Array<{ column: string }>;
          },
      );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ source: '<stdin>', line: 3, metadata: {} });
    expect(lines[0]?.issues.map(({ column }) => column)).toEqual([
      'DATA_WYST',
      'ZAPLATAB',
      'ILOSC',
    ]);
    expect(result.stderr).toBe('records: read=3 accepted=2 rejected=1\n');
  });

  it('infers unlisted columns while explicit text preserves leading zeroes', async () => {
    const result = await collectCliStreamResult(
      csvstackStream([...schemaArgs, '--infer-schema'], context('IDENTFAK,RATIO\n01,1.50\n02,2\n')),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'IDENTFAK,RATIO,DATA_WYST,ZAPLATAB,ILOSC,OPTIONAL\n01,1.50,,,,\n02,2,,,,\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });

  it('uses locale grouping through the existing -L alias', async () => {
    const result = await collectCliStreamResult(
      csvstackStream([...schemaArgs, '-L', 'de-DE'], context('IDENTFAK,ZAPLATAB\n01,"1.234,50"\n')),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'IDENTFAK,ZAPLATAB,DATA_WYST,ILOSC,OPTIONAL\n01,1234.50,,,\n',
      stderr: 'records: read=1 accepted=1 rejected=0\n',
    });
  });
});
