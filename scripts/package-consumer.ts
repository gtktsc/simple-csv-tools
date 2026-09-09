import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { execa } from 'execa';

export type PackedPackageInstallOptions = {
  artifactPath: string;
  cacheDirectory: string;
  consumerDirectory: string;
  packageName: string;
  devDependencies?: Record<string, string>;
};

export const installPackedPackage = async (
  options: PackedPackageInstallOptions,
): Promise<string> => {
  const { artifactPath, cacheDirectory, consumerDirectory, packageName } = options;
  await writeFile(
    join(consumerDirectory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: {
        [packageName]: pathToFileURL(artifactPath).href,
      },
      devDependencies: options.devDependencies,
    }),
  );
  await execa('npm', ['install', '--no-audit', '--no-fund', '--omit=peer'], {
    cwd: consumerDirectory,
    env: {
      ...process.env,
      npm_config_cache: cacheDirectory,
      npm_config_dry_run: 'false',
      npm_config_update_notifier: 'false',
    },
  });
  return join(consumerDirectory, 'node_modules', ...packageName.split('/'));
};
