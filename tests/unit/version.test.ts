import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { readPackageIdentity } from '../../src/version.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
  );
});

describe('package identity', () => {
  it('reads package name and version from package metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-version-'));
    directories.push(directory);
    const path = join(directory, 'package.json');
    await writeFile(path, JSON.stringify({ name: 'fixture-csv-tools', version: '2.3.4' }));

    expect(readPackageIdentity(pathToFileURL(path))).toEqual({
      name: 'fixture-csv-tools',
      version: '2.3.4',
    });
  });

  it('rejects incomplete package metadata', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-version-'));
    directories.push(directory);
    const path = join(directory, 'package.json');
    await writeFile(path, JSON.stringify({ name: 'fixture-csv-tools' }));

    expect(() => readPackageIdentity(pathToFileURL(path))).toThrow(
      'Package metadata must contain name and version',
    );

    await writeFile(path, 'null');
    expect(() => readPackageIdentity(pathToFileURL(path))).toThrow(
      'Package metadata must contain name and version',
    );
  });
});
