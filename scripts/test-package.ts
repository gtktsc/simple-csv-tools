import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { execa } from 'execa';

import { installPackedPackage } from './package-consumer.js';
import { verifyInstalledPackage } from './package-smoke.js';

type PackageMetadata = {
  name: string;
  version: string;
  bin?: Record<string, string>;
  private?: boolean;
  license?: string;
  repository?: { type?: string; url?: string };
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  publishConfig?: { access?: string };
};

const optionalDatabaseDrivers = ['mssql', 'mysql2', 'oracledb', 'pg'] as const;

const root = process.cwd();
const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as PackageMetadata;
const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-package-'));
const cacheDirectory = join(root, '.tmp/npm-cache');
const packDirectory = join(directory, 'pack');
const consumerDirectory = join(directory, 'consumer');

const assertPublishMetadata = (packageJson: PackageMetadata): void => {
  if (packageJson.private) throw new Error('Package is marked private');
  if (packageJson.license !== 'MIT') throw new Error('Package license must be MIT');
  if (packageJson.publishConfig?.access !== 'public')
    throw new Error('Package must publish publicly');
  if (
    packageJson.repository?.type !== 'git' ||
    packageJson.repository.url !== 'git+https://github.com/gtktsc/simple-csv-tools.git'
  ) {
    throw new Error('Package repository must match the expected repository');
  }
  if (!packageJson.bin || Object.keys(packageJson.bin).length === 0) {
    throw new Error('Package must declare at least one binary');
  }
  if (Object.keys(packageJson.bin).some((bin) => !bin.startsWith('simple-csv-'))) {
    throw new Error('Every package binary must use the simple-csv- namespace');
  }
  for (const driver of optionalDatabaseDrivers) {
    if (packageJson.dependencies?.[driver]) {
      throw new Error(`${driver} must not be a required production dependency`);
    }
    if (
      !packageJson.peerDependencies?.[driver] ||
      !packageJson.peerDependenciesMeta?.[driver]?.optional
    ) {
      throw new Error(`${driver} must be an optional peer dependency`);
    }
    if (!packageJson.devDependencies?.[driver]) {
      throw new Error(`${driver} must remain a development dependency for backend tests`);
    }
  }
};

const assertPackageContents = (packagePaths: readonly string[]): void => {
  const paths = new Set(packagePaths);
  for (const required of [
    'LICENSE',
    'README.md',
    'package.json',
    'schema/commands.json',
    'skills/simple-csv-tools/SKILL.md',
    'skills/simple-csv-tools/references/recipes.md',
    'skills/simple-csv-tools/references/library.md',
    'dist/index.js',
    'dist/index.d.ts',
    'dist/convert.js',
    'dist/convert.d.ts',
    'dist/adapters/sql/index.js',
    'dist/adapters/sql/index.d.ts',
  ]) {
    if (!paths.has(required)) throw new Error(`Packed artifact missing ${required}`);
  }
  for (const forbidden of ['src/', 'tests/', 'plans/', 'man/', 'examples/', 'dist/scripts/']) {
    if (packagePaths.some((path) => path.startsWith(forbidden))) {
      throw new Error(`Packed artifact contains ${forbidden}`);
    }
  }
  for (const path of packagePaths) {
    if (/\.md$/i.test(path) && path !== 'README.md' && !path.startsWith('skills/')) {
      throw new Error(`Packed artifact contains unexpected Markdown: ${path}`);
    }
  }
};

const smokeSource = (packageName: string): string => {
  return `
import * as csvApi from '${packageName}';
import { detectSqlBackend } from '${packageName}/sql';

const { parseCsv, parseCsvObjects, stringifyCsv } = csvApi;
for (const alias of ['reader', 'writer', 'DictReader', 'DictWriter', 'commands']) {
  if (alias in csvApi) throw new Error(\`removed legacy export still present: \${alias}\`);
}
if (parseCsv('a,b\\n1,2\\n')[1]?.[0] !== '1') throw new Error('parseCsv export failed');
if (parseCsvObjects('a,b\\n1,2\\n')[0]?.a !== '1') throw new Error('parseCsvObjects export failed');
if (stringifyCsv([['a'], ['1']]) !== 'a\\n1\\n') throw new Error('stringifyCsv export failed');
if (detectSqlBackend('postgresql://localhost/data') !== 'postgresql') throw new Error('sql export failed');
`;
};

try {
  await Promise.all([
    mkdir(packDirectory, { recursive: true }),
    mkdir(consumerDirectory, { recursive: true }),
  ]);
  const packed = await execa('npm', ['pack', '--json', '--pack-destination', packDirectory], {
    cwd: root,
    env: {
      ...process.env,
      npm_config_cache: cacheDirectory,
      npm_config_dry_run: 'false',
      npm_config_foreground_scripts: 'false',
      npm_config_ignore_scripts: 'false',
    },
  });
  const report = JSON.parse(packed.stdout) as Array<{
    filename: string;
    files: Array<{ path: string }>;
  }>;
  const artifact = report[0];
  if (!artifact) throw new Error('npm pack returned no artifact');
  const artifactPath = join(packDirectory, artifact.filename);

  assertPublishMetadata(metadata);
  assertPackageContents(artifact.files.map(({ path }) => path));
  await execa('attw', ['--profile', 'esm-only', artifactPath], {
    cwd: root,
    preferLocal: true,
    stdio: 'inherit',
  });

  await installPackedPackage({
    artifactPath,
    cacheDirectory,
    consumerDirectory,
    packageName: metadata.name,
    devDependencies: {
      typescript: metadata.devDependencies?.typescript ?? '',
      '@types/node': metadata.devDependencies?.['@types/node'] ?? '',
    },
  });
  await writeFile(join(consumerDirectory, 'smoke.mjs'), smokeSource(metadata.name));
  await execa(process.execPath, ['smoke.mjs'], { cwd: consumerDirectory });

  for (const bin of Object.keys(metadata.bin ?? {})) {
    const executable = join(
      consumerDirectory,
      'node_modules',
      '.bin',
      `${bin}${process.platform === 'win32' ? '.cmd' : ''}`,
    );
    const result = await execa(executable, ['--version'], {
      cwd: consumerDirectory,
      reject: false,
    });
    if (result.exitCode !== 0 || result.stdout !== `${bin} ${metadata.version}`) {
      throw new Error(`${bin} package smoke failed: ${result.stderr}`);
    }
  }

  await verifyInstalledPackage(consumerDirectory, Object.keys(metadata.bin ?? {}));

  process.stdout.write(`package smoke passed: ${artifact.filename}\n`);
} finally {
  await rm(directory, { force: true, recursive: true });
}
