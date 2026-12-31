import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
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

const setup = async (): Promise<{
  directory: string;
  input: string;
  schema: string;
  script: string;
}> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-script-'));
  directories.push(directory);
  const input = join(directory, 'lines.csv');
  await writeFile(input, 'id,amount\n01,16253093.77\n02,0.01\n');
  const schema = join(directory, 'schema.json');
  await writeFile(
    schema,
    JSON.stringify({
      id: { type: 'text', required: true },
      amount: { type: 'decimal', scale: 2 },
    }),
  );
  const script = join(directory, 'report.sql');
  await writeFile(
    script,
    [
      "CREATE TEMP TABLE details AS SELECT id, amount, 'a;b' AS note FROM lines ORDER BY id;",
      'CREATE TEMP VIEW summary AS SELECT DECIMAL_SUM(amount) AS total FROM lines;',
      'CREATE TEMP TABLE audit AS SELECT count(*) AS records FROM lines;',
    ].join('\n'),
  );
  return { directory, input, schema, script };
};

describe('csvsql script workflow', () => {
  it('loads once, stages every result, streams stdout, and publishes execution manifest', async () => {
    const { directory, input, schema, script } = await setup();
    const details = join(directory, 'out', 'details.csv');
    const audit = join(directory, 'out', 'audit.csv');
    const execution = join(directory, 'out', 'execution.json');
    const result = await collectCliStreamResult(
      csvsqlStream(
        [
          input,
          '--schema',
          schema,
          '--script',
          script,
          '--result',
          `details=${details}`,
          '--result',
          'summary=-',
          '--result',
          `audit=${audit}`,
          '--execution-manifest',
          execution,
        ],
        {
          cwd: directory,
          env: {},
          outputOptions: { force: false, mkdir: true },
        },
      ),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'total\n16253093.78\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
    expect(await readFile(details, 'utf8')).toBe(
      'id,amount,note\n01,16253093.77,a;b\n02,0.01,a;b\n',
    );
    expect(await readFile(audit, 'utf8')).toBe('records\n2\n');
    const manifest = JSON.parse(await readFile(execution, 'utf8')) as unknown as {
      status: string;
      read: number;
      accepted: number;
      rejected: number;
      results: Array<{
        name: string;
        path: string;
        status: string;
        bytes: number;
        sha256: string;
      }>;
    };
    expect(manifest).toMatchObject({
      status: 'complete',
      read: 2,
      accepted: 2,
      rejected: 0,
      results: [
        { name: 'details', path: details, status: 'published' },
        { name: 'summary', path: '-', status: 'published' },
        { name: 'audit', path: audit, status: 'published' },
      ],
    });
    for (const entry of manifest.results) {
      expect(entry.bytes).toBeGreaterThan(0);
      expect(entry.sha256).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(manifest.results[0].sha256).toBe(
      createHash('sha256')
        .update(await readFile(details))
        .digest('hex'),
    );
  });

  it('publishes completed_with_rejects outputs with code 3', async () => {
    const { directory, input, schema, script } = await setup();
    await writeFile(input, 'id,amount\n01,1.00\n02,bad\n03,2.00\n');
    const details = join(directory, 'details.csv');
    const execution = join(directory, 'execution.json');
    const result = await collectCliStreamResult(
      csvsqlStream(
        [
          input,
          '--schema',
          schema,
          '--on-invalid',
          'skip',
          '--script',
          script,
          '--result',
          `details=${details}`,
          '--execution-manifest',
          execution,
        ],
        { cwd: directory, env: {} },
      ),
    );

    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe('records: read=3 accepted=2 rejected=1\n');
    const manifest = JSON.parse(await readFile(execution, 'utf8')) as unknown as {
      status: string;
    };
    expect(manifest.status).toBe('completed_with_rejects');
    expect(await readFile(details, 'utf8')).not.toContain('bad');
  });

  it('does not publish results after SQL failure and records failed execution', async () => {
    const { directory, input, schema } = await setup();
    const script = join(directory, 'broken.sql');
    await writeFile(script, 'CREATE TEMP TABLE details AS SELECT * FROM missing;');
    const details = join(directory, 'details.csv');
    const execution = join(directory, 'execution.json');
    const result = await collectCliStreamResult(
      csvsqlStream(
        [
          input,
          '--schema',
          schema,
          '--script',
          script,
          '--result',
          `details=${details}`,
          '--execution-manifest',
          execution,
        ],
        { cwd: directory, env: {} },
      ),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('no such table: missing');
    await expect(stat(details)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(JSON.parse(await readFile(execution, 'utf8'))).toMatchObject({
      status: 'failed',
      results: [{ name: 'details', status: 'not_published' }],
    });
  });

  it('supports explicit query-file without changing legacy query behavior', async () => {
    const { directory, input } = await setup();
    const query = join(directory, 'query.sql');
    await writeFile(query, 'SELECT id FROM lines ORDER BY id');
    const result = await runCommand(
      csvsql,
      [input, '--tables', 'lines', '-y', '0', '--query-file', query],
      { cwd: directory },
    );

    expect(result).toEqual({ exitCode: 0, stdout: 'id\n1.0\n2.0\n', stderr: '' });
  });

  it('imports inferred date and datetime columns like the inline query', async () => {
    const { directory } = await setup();
    const input = join(directory, 'orders.csv');
    await writeFile(
      input,
      [
        'id,total,placed_at,paid_at',
        '1001,49.90,2026-10-02,2026-10-02T10:15:00',
        '1002,120.00,2026-10-03,',
        '1003,15.50,,2026-10-09T08:00:00',
      ].join('\n'),
    );
    const sql = [
      'SELECT id, placed_at, paid_at, typeof(placed_at) AS placed_type,',
      'typeof(paid_at) AS paid_type FROM orders ORDER BY id',
    ].join(' ');
    const query = join(directory, 'orders.sql');
    await writeFile(query, sql);

    const fromFile = await runCommand(csvsql, [input, '--query-file', query], { cwd: directory });
    const inline = await runCommand(csvsql, [input, '--query', sql], { cwd: directory });

    expect(fromFile).toEqual({
      exitCode: 0,
      stdout: [
        'id,placed_at,paid_at,placed_type,paid_type',
        '1001.0,2026-10-02,2026-10-02 10:15:00,text,text',
        '1002.0,2026-10-03,,text,null',
        '1003.0,,2026-10-09 08:00:00,null,text',
        '',
      ].join('\n'),
      stderr: '',
    });
    expect(fromFile).toEqual(inline);
  });

  it('leaves dates inferred by --infer-schema to the schema format check', async () => {
    const { directory } = await setup();
    const input = join(directory, 'orders.csv');
    await writeFile(input, 'id,placed_at\n1001,2026-10-02\n');
    const query = join(directory, 'orders.sql');
    await writeFile(query, 'SELECT placed_at FROM orders');

    const result = await runCommand(csvsql, [input, '--infer-schema', '--query-file', query], {
      cwd: directory,
    });

    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: [
        `${input}:2: invalid record: placed_at: date schema format is missing`,
        'records: read=1 accepted=0 rejected=1',
        '',
      ].join('\n'),
    });
  });

  it('spools stdin once and reopens it for the inference and loading passes', async () => {
    const { directory } = await setup();
    const query = join(directory, 'stdin-query.sql');
    await writeFile(query, 'SELECT sum(value) AS total FROM lines');
    let reads = 0;
    const result = await collectCliStreamResult(
      csvsqlStream(['--infer-schema', '--tables', 'lines', '--query-file', query], {
        cwd: directory,
        env: {},
        readStdinStream: () => {
          reads += 1;
          return (async function* () {
            yield Buffer.from('value\n1\n');
            yield Buffer.from('2.5\n');
          })();
        },
      }),
    );

    expect(reads).toBe(1);
    expect(result).toEqual({
      exitCode: 0,
      stdout: 'total\n3.5\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });
});
