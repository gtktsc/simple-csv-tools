import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execa } from 'execa';
import { afterEach, describe, expect, it } from 'vitest';

import { installPackedPackage } from '../../scripts/package-consumer.js';

const directories: string[] = [];
const originalDryRun = process.env.npm_config_dry_run;

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { force: true, recursive: true })),
  );
  if (originalDryRun === undefined) delete process.env.npm_config_dry_run;
  else process.env.npm_config_dry_run = originalDryRun;
});

describe('packed-package consumer', () => {
  it.each(['package', 'RUNNER~1', 'package with spaces %20 #hash'])(
    'installs from %s without exposing repository dependencies',
    async (packageDirectoryName) => {
      process.env.npm_config_dry_run = 'true';
      const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-consumer-test-'));
      directories.push(directory);
      const packageDirectory = join(directory, packageDirectoryName);
      const consumerDirectory = join(directory, 'consumer');
      await Promise.all([
        mkdir(packageDirectory, { recursive: true }),
        mkdir(consumerDirectory, { recursive: true }),
      ]);
      await writeFile(
        join(packageDirectory, 'package.json'),
        JSON.stringify({
          name: 'package-smoke-isolation-fixture',
          version: '1.0.0',
          type: 'module',
          main: 'index.js',
        }),
      );
      await writeFile(join(packageDirectory, 'index.js'), "import 'execa';\n");

      const packed = await execa('npm', ['pack', '--json', '--ignore-scripts'], {
        cwd: packageDirectory,
        env: {
          ...process.env,
          npm_config_cache: join(directory, 'npm-cache'),
          npm_config_dry_run: 'false',
        },
      });
      const report = JSON.parse(packed.stdout) as Array<{ filename: string }>;
      const filename = report[0]?.filename;
      if (!filename) throw new Error('Fixture package did not produce an artifact');

      await installPackedPackage({
        artifactPath: join(packageDirectory, filename),
        cacheDirectory: join(directory, 'npm-cache'),
        consumerDirectory,
        packageName: 'package-smoke-isolation-fixture',
      });

      const imported = await execa(
        process.execPath,
        ['-e', "import('package-smoke-isolation-fixture')"],
        {
          cwd: consumerDirectory,
          reject: false,
        },
      );
      expect(imported.exitCode).not.toBe(0);
      expect(imported.stderr).toContain("Cannot find package 'execa'");
    },
  );
});
