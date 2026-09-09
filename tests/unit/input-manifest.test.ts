import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseInputManifestCommandOptions } from '@cli/input-manifest-options';
import { readInputManifest } from '@services/input-manifest';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('input manifest', () => {
  it('parses exact options and preserves values after --', () => {
    expect(
      parseInputManifestCommandOptions([
        '--inputs=sources.csv',
        '--path-column',
        'line_file',
        '--metadata',
        'source_key,month,one_off',
        '--',
        '--inputs',
      ]),
    ).toEqual({
      argv: ['--', '--inputs'],
      active: true,
      inputs: 'sources.csv',
      pathColumn: 'line_file',
      metadata: ['source_key', 'month', 'one_off'],
    });
  });

  it.each([
    [['--path-column', 'line_file'], 'require --inputs'],
    [['--inputs', '-'], 'manifest file path'],
    [['--inputs', 'sources.csv'], 'requires --path-column'],
    [
      ['--inputs', 'sources.csv', '--path-column', 'line_file', '--metadata', 'line_file'],
      'must not also',
    ],
    [
      ['--inputs', 'sources.csv', '--path-column', 'line_file', '--metadata', 'a,,b'],
      'empty column',
    ],
    [
      ['--inputs', 'sources.csv', '--path-column', 'line_file', '--metadata', 'a,a'],
      'duplicate columns',
    ],
    [['--inputs', 'a.csv', '--inputs=b.csv', '--path-column', 'line_file'], 'specified once'],
    [['--inputs', 'a.csv', '--path-column', 'one', '--path-column=two'], 'specified once'],
    [
      ['--inputs', 'a.csv', '--path-column', 'line_file', '--metadata', 'a', '--metadata=b'],
      'specified once',
    ],
    [['--inputs'], 'expected one argument'],
  ] as const)('rejects invalid manifest argv %#', (argv, message) => {
    expect(() => parseInputManifestCommandOptions(argv)).toThrow(message);
  });

  it('resolves sources relative to the manifest and keeps row order', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-manifest-'));
    directories.push(directory);
    await mkdir(join(directory, 'data'));
    await writeFile(join(directory, 'data', 'a.csv'), 'id\n01\n');
    await writeFile(join(directory, 'data', 'b.csv'), 'id\n02\n');
    await writeFile(
      join(directory, 'sources.csv'),
      'line_file,source_key,month,one_off,unused\ndata/b.csv,B,8,false,x\ndata/a.csv,A,7,true,y\n',
    );

    const manifest = await readInputManifest({
      path: 'sources.csv',
      pathColumn: 'line_file',
      metadata: ['source_key', 'month', 'one_off'],
      cwd: directory,
    });

    expect(manifest.sources.map(({ path }) => path)).toEqual([
      join(directory, 'data', 'b.csv'),
      join(directory, 'data', 'a.csv'),
    ]);
    expect(manifest.sources[0]?.metadata).toEqual({
      source_key: 'B',
      month: '8',
      one_off: 'false',
    });
  });

  it('preserves absolute source paths from a manifest', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-manifest-absolute-'));
    directories.push(directory);
    const source = join(directory, 'source.csv');
    await writeFile(source, 'id\n1\n');
    await writeFile(join(directory, 'sources.csv'), `line_file\n${source}\n`);

    const manifest = await readInputManifest({
      path: 'sources.csv',
      pathColumn: 'line_file',
      metadata: [],
      cwd: directory,
    });
    expect(manifest.sources[0]?.path).toBe(source);
  });

  it('fails closed for missing columns, blank paths, dash, and missing files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-manifest-invalid-'));
    directories.push(directory);
    for (const [name, source, expected] of [
      ['missing-column.csv', 'other\na.csv\n', 'column is missing'],
      ['blank.csv', 'line_file\n\n', 'invalid source path'],
      ['dash.csv', 'line_file\n-\n', 'invalid source path'],
      ['missing-file.csv', 'line_file\nmissing.csv\n', 'source is missing'],
    ] as const) {
      await writeFile(join(directory, name), source);
      await expect(
        readInputManifest({ path: name, pathColumn: 'line_file', metadata: [], cwd: directory }),
      ).rejects.toThrow(expected);
    }
  });

  it('rejects unreadable manifests, duplicate headers, ragged rows, and directories', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-manifest-shapes-'));
    directories.push(directory);
    await mkdir(join(directory, 'folder'));
    await writeFile(join(directory, 'duplicate.csv'), 'line_file,line_file\na.csv,a.csv\n');
    await writeFile(join(directory, 'ragged.csv'), 'line_file\nmissing.csv,extra\n');
    await writeFile(join(directory, 'directory.csv'), 'line_file\nfolder\n');

    for (const [path, message] of [
      ['missing.csv', 'cannot read input manifest'],
      ['duplicate.csv', 'duplicate header names'],
      ['ragged.csv', 'fields outside the header'],
      ['directory.csv', 'source is missing'],
    ] as const) {
      await expect(
        readInputManifest({ path, pathColumn: 'line_file', metadata: [], cwd: directory }),
      ).rejects.toThrow(message);
    }
  });
});
