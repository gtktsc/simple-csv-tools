import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvstack, parseStackSchemaCommonOptions } from '@cli/commands/csvstack/command';

import { runCommand } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

const setup = async (): Promise<{ directory: string; schema: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'csvstack-schema-matrix-'));
  directories.push(directory);
  const schema = join(directory, 'schema.json');
  await writeFile(
    schema,
    JSON.stringify({
      id: { type: 'integer', required: true },
      value: { type: 'decimal', scale: 2 },
    }),
  );
  return { directory, schema };
};

describe('csvstack schema option routing', () => {
  it('parses shared schema options, boundaries, and repeated null values', () => {
    expect(
      parseStackSchemaCommonOptions([
        '--locale=de_DE',
        '--blanks',
        '--null-value',
        'NA',
        '--null-value=NULL',
        '--',
        '--locale',
        'ignored',
      ]),
    ).toEqual({
      argv: ['--', '--locale', 'ignored'],
      locale: 'de_DE',
      blanks: true,
      nullValue: ['NA', 'NULL'],
    });
    expect(parseStackSchemaCommonOptions([])).toEqual({
      argv: [],
      locale: undefined,
      blanks: false,
      nullValue: undefined,
    });
    expect(() => parseStackSchemaCommonOptions(['-L'])).toThrow('expected one argument');
    expect(() => parseStackSchemaCommonOptions(['--locale', 'en_US', '-L', 'de_DE'])).toThrow(
      '--locale may be specified once',
    );
  });

  it('validates and serializes schema rows with BOM and line numbers', async () => {
    const { directory, schema } = await setup();
    const result = await runCommand(csvstack, ['--schema', schema, '--linenumbers', '--add-bom'], {
      cwd: directory,
      stdin: 'id,value\n1,2.5\n2,\n',
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: '\uFEFFline_number,id,value\n1,1,2.50\n2,2,\n',
      stderr: 'records: read=2 accepted=2 rejected=0\n',
    });
  });

  it('stops on the first invalid record and keeps accepted prefix output', async () => {
    const { directory, schema } = await setup();
    const result = await runCommand(csvstack, ['--schema', schema], {
      cwd: directory,
      stdin: 'id,value\n1,1.00\nbad,2.00\n3,3.00\n',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('id,value\n1,1.00\n');
    expect(result.stderr).toContain('<stdin>:3: invalid record');
    expect(result.stderr).toContain('records: read=2 accepted=1 rejected=1');
  });

  it('skips invalid and extra-column rows with exit code three or zero', async () => {
    const { directory, schema } = await setup();
    const input = 'id,value\n1,1.00\n2,2.00,extra\n3,bad\n4,4.00\n';
    const rejected = await runCommand(csvstack, ['--schema', schema, '--on-invalid', 'skip'], {
      cwd: directory,
      stdin: input,
    });
    expect(rejected.exitCode).toBe(3);
    expect(rejected.stdout).toBe('id,value\n1,1.00\n4,4.00\n');

    const allowed = await runCommand(
      csvstack,
      ['--schema', schema, '--on-invalid', 'skip', '--allow-invalid'],
      { cwd: directory, stdin: input },
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stderr).toContain('rejected=2');
  });

  it('collects rejects and publishes their source metadata', async () => {
    const { directory, schema } = await setup();
    const result = await runCommand(
      csvstack,
      ['--schema', schema, '--on-invalid', 'collect', '--rejects', 'rejects.jsonl'],
      { cwd: directory, stdin: 'id,value\nnope,1.00\n' },
    );

    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe('id,value\n');
    expect(JSON.parse(await readFile(join(directory, 'rejects.jsonl'), 'utf8'))).toMatchObject({
      source: '<stdin>',
      line: 2,
      values: { id: 'nope', value: '1.00' },
    });
  });

  it('infers aligned schemas, metadata, null values, and collected ragged rows', async () => {
    const { directory } = await setup();
    const first = join(directory, 'first.csv');
    const second = join(directory, 'second.csv');
    await writeFile(first, 'id,value\n1,1.2\n');
    await writeFile(second, 'value,id\nNA,2\n3.4,3,extra\n');
    const result = await runCommand(
      csvstack,
      [
        '--infer-schema',
        '--null-value',
        'NA',
        '--groups',
        'A,B',
        '--group-name',
        'batch',
        '--on-invalid',
        'collect',
        '--rejects',
        'infer-rejects.jsonl',
        first,
        second,
      ],
      { cwd: directory },
    );

    expect(result.exitCode).toBe(3);
    expect(result.stdout).toBe('batch,id,value\nA,1,1.2\nB,2,\n');
    expect(result.stderr).toContain('records: read=3 accepted=2 rejected=1');
    expect(await readFile(join(directory, 'infer-rejects.jsonl'), 'utf8')).toContain(
      'extra_columns',
    );
  });

  it('uses manifest metadata and resolves relative source paths', async () => {
    const { directory, schema } = await setup();
    const source = join(directory, 'source.csv');
    const manifest = join(directory, 'inputs.csv');
    await writeFile(source, 'id,value\n1,1.00\n');
    await writeFile(manifest, 'path,batch\nsource.csv,A\n');
    const metadataSchema = join(directory, 'metadata-schema.json');
    await writeFile(
      metadataSchema,
      JSON.stringify({
        batch: { type: 'text', required: true },
        id: { type: 'integer', required: true },
        value: { type: 'decimal', scale: 2 },
      }),
    );

    const result = await runCommand(
      csvstack,
      [
        '--schema',
        metadataSchema,
        '--inputs',
        manifest,
        '--path-column',
        'path',
        '--metadata',
        'batch',
      ],
      { cwd: directory },
    );
    expect(result.stdout).toBe('batch,id,value\nA,1,1.00\n');
    expect(result.exitCode).toBe(0);
    expect(schema).toContain('schema.json');
  });

  it('adds filename metadata and rejects group/manifest conflicts', async () => {
    const { directory } = await setup();
    const source = join(directory, 'source.csv');
    const manifest = join(directory, 'inputs.csv');
    await writeFile(source, 'id\n1\n');
    await writeFile(manifest, 'path\nsource.csv\n');

    const filenames = await runCommand(csvstack, ['--infer-schema', '--filenames', source], {
      cwd: directory,
    });
    expect(filenames.stdout).toBe('group,id\nsource.csv,True\n');

    const mismatch = await runCommand(
      csvstack,
      ['--infer-schema', '--groups', 'only-one', source, source],
      { cwd: directory },
    );
    expect(mismatch).toMatchObject({ exitCode: 2, stdout: '' });

    const conflict = await runCommand(
      csvstack,
      ['--infer-schema', '--inputs', manifest, '--path-column', 'path', '--filenames'],
      { cwd: directory },
    );
    expect(conflict.exitCode).toBe(2);
    expect(conflict.stderr).toContain('--inputs excludes positional files');
  });

  it('returns schema-loading and strict-schema errors as stream completion', async () => {
    const { directory, schema } = await setup();
    const missing = await runCommand(csvstack, ['--schema', 'missing.json'], {
      cwd: directory,
      stdin: 'id\n1\n',
    });
    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain('cannot read schema: missing.json');

    const strict = await runCommand(csvstack, ['--schema', schema, '--strict-schema'], {
      cwd: directory,
      stdin: 'id,value,extra\n1,1.00,x\n',
    });
    expect(strict.exitCode).toBe(1);
    expect(strict.stderr).toContain('column is not described by schema: extra');
  });
});
