import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvstackSchemaStream } from '@cli/commands/csvstack/schema';
import type { InputManifestCommandOptions } from '@cli/input-manifest-options';
import { collectCliStreamResult } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';

const directories: string[] = [];
const manifest: InputManifestCommandOptions = { argv: [], active: false, metadata: [] };

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const setup = async (): Promise<{ cwd: string; schema: string }> => {
  const cwd = await mkdtemp(join(tmpdir(), 'csvstack-schema-defensive-'));
  directories.push(cwd);
  const schema = join(cwd, 'schema.json');
  await writeFile(schema, JSON.stringify({ id: { type: 'integer', required: true } }));
  return { cwd, schema };
};

const options = (overrides: Partial<SchemaCommandOptions>): SchemaCommandOptions => ({
  argv: [],
  active: true,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail',
  allowInvalid: false,
  ...overrides,
});

const run = (schema: SchemaCommandOptions, cwd: string, stdin: string, argv: string[] = []) =>
  collectCliStreamResult(
    csvstackSchemaStream(
      schema,
      { ...manifest, argv },
      { argv, blanks: false },
      { cwd, env: {}, stdin },
    ),
  );

describe('csvstack schema defensive contracts', () => {
  it('defends collect mode when called without a rejects writer', async () => {
    const { cwd, schema } = await setup();
    const validated = await run(options({ schema, onInvalid: 'collect' }), cwd, 'id\nbad\n');
    const inferred = await run(
      options({ inferSchema: true, onInvalid: 'collect' }),
      cwd,
      'id\n1,x\n',
    );

    expect(validated).toMatchObject({ exitCode: 1, stdout: '' });
    expect(validated.stderr).toContain('collect mode requires a rejects writer');
    expect(inferred).toMatchObject({ exitCode: 1, stdout: '' });
    expect(inferred.stderr).toContain('collect mode requires a rejects writer');
  });

  it('discards an opened rejects writer after schema loading fails', async () => {
    const { cwd } = await setup();
    const result = await run(
      options({ schema: 'missing.json', onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      cwd,
      'id\n1\n',
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('cannot read schema: missing.json');
  });

  it('fails inferred schema output on first ragged row', async () => {
    const { cwd } = await setup();
    const result = await run(options({ inferSchema: true }), cwd, 'id\n1,x\n2\n');

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('<stdin>:2: invalid record');
  });

  it('numbers inferred schema rows', async () => {
    const { cwd } = await setup();
    const result = await run(options({ inferSchema: true }), cwd, 'id\n1\n', ['--linenumbers']);

    expect(result).toMatchObject({ exitCode: 0, stdout: 'line_number,id\n1,True\n' });
  });

  it('supports validation without a schema in the internal stream contract', async () => {
    const { cwd } = await setup();
    const result = await run(options({}), cwd, 'id\n1\n');
    expect(result).toMatchObject({ exitCode: 0, stdout: 'id\n1\n' });
  });

  it('adds default group metadata and a BOM to inferred output', async () => {
    const { cwd } = await setup();
    const source = join(cwd, 'source.csv');
    await writeFile(source, 'id\n1\n');
    const result = await run(options({ inferSchema: true }), cwd, '', [
      '--groups',
      'A',
      '--add-bom',
      source,
    ]);
    expect(result).toMatchObject({ exitCode: 0, stdout: '\uFEFFgroup,id\nA,True\n' });
  });

  it('collects inferred stdin rejects with stdin source metadata', async () => {
    const { cwd } = await setup();
    const result = await run(
      options({ inferSchema: true, onInvalid: 'collect', rejects: 'rejects.jsonl' }),
      cwd,
      'id\n1,extra\n',
    );
    expect(result.exitCode).toBe(3);
    expect(await readFile(join(cwd, 'rejects.jsonl'), 'utf8')).toContain('"source":"<stdin>"');
  });
});
