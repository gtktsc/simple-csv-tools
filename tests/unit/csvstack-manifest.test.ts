import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvstackStream } from '@cli/commands/csvstack';
import { collectCliStreamResult } from '@cli/run';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const setup = async (): Promise<{ directory: string; manifest: string; schema: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-stack-manifest-'));
  directories.push(directory);
  await mkdir(join(directory, 'data'));
  await writeFile(join(directory, 'data', 'a.csv'), 'id,amount,a_only\n01,1.2,A\n');
  await writeFile(join(directory, 'data', 'b.csv'), 'id,amount,b_only\n02,2.34,B\n');
  const manifest = join(directory, 'sources.csv');
  await writeFile(
    manifest,
    'line_file,source_key,month,one_off\ndata/b.csv,B,8,false\ndata/a.csv,A,7,true\n',
  );
  const schema = join(directory, 'schema.json');
  await writeFile(
    schema,
    JSON.stringify({
      source_key: { type: 'text', required: true },
      month: { type: 'integer' },
      one_off: { type: 'boolean' },
      id: { type: 'text', required: true },
      amount: { type: 'decimal', scale: 2 },
    }),
  );
  return { directory, manifest, schema };
};

describe('csvstack input manifest', () => {
  it('injects typed metadata, preserves manifest order, and unions source headers', async () => {
    const { directory, manifest, schema } = await setup();
    const result = await collectCliStreamResult(
      csvstackStream(
        [
          '--inputs',
          manifest,
          '--path-column',
          'line_file',
          '--metadata',
          'source_key,month,one_off',
          '--schema',
          schema,
        ],
        { cwd: directory, env: {} },
      ),
    );

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'source_key,month,one_off,id,amount,b_only,a_only\nB,8,False,02,2.34,B,\nA,7,True,01,1.20,,A\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });

  it('includes source metadata in rejects and returns 3', async () => {
    const { directory, manifest, schema } = await setup();
    await writeFile(
      manifest,
      'line_file,source_key,month,one_off\ndata/b.csv,B,bad,false\ndata/a.csv,A,7,true\n',
    );
    const rejects = join(directory, 'rejects.jsonl');
    const result = await collectCliStreamResult(
      csvstackStream(
        [
          '--inputs',
          manifest,
          '--path-column',
          'line_file',
          '--metadata',
          'source_key,month,one_off',
          '--schema',
          schema,
          '--on-invalid',
          'collect',
          '--rejects',
          rejects,
        ],
        { cwd: directory, env: {} },
      ),
    );

    expect(result.exitCode).toBe(3);
    const rejected = JSON.parse(await readFile(rejects, 'utf8')) as unknown as {
      metadata: Record<string, string>;
      issues: Array<{ column: string; code: string }>;
    };
    expect(rejected.metadata).toEqual({ source_key: 'B', month: 'bad', one_off: 'false' });
    expect(rejected.issues).toMatchObject([{ column: 'month', code: 'invalid_integer' }]);
  });

  it('rejects manifest conflicts before reading source records', async () => {
    const { directory, manifest } = await setup();
    const result = await collectCliStreamResult(
      csvstackStream(['--inputs', manifest, '--path-column', 'line_file', '--filenames'], {
        cwd: directory,
        env: {},
      }),
    );

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('--inputs excludes positional files');
    expect(result.stderr).toContain('records: read=0 accepted=0 rejected=0');
  });
});
