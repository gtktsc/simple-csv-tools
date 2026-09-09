import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  assertUniqueSnapshotPaths,
  cliSnapshotExamples,
  formatCliSnapshot,
  getSnapshotRelativePath,
  runCliSnapshotExample,
} from '@examples/index';

const projectRootPath = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const snapshotDirectory = resolve(projectRootPath, '__snapshots__/cli');

assertUniqueSnapshotPaths(cliSnapshotExamples);

const snapshots = cliSnapshotExamples.map((example) => {
  const result = runCliSnapshotExample(example, {
    projectRootPath,
    runtime: 'compiled',
  });
  const expectedExitCode = example.expectedExitCode ?? 0;
  if (result.code !== expectedExitCode) {
    throw new Error(
      `${example.command}: ${example.title} exited with ${String(result.code)}; expected ${expectedExitCode}: ${result.stderr}`,
    );
  }

  return {
    output: formatCliSnapshot(example, result),
    relativePath: getSnapshotRelativePath(example),
  };
});

rmSync(snapshotDirectory, { force: true, recursive: true });
mkdirSync(snapshotDirectory, { recursive: true });

for (const snapshot of snapshots) {
  const filePath = resolve(snapshotDirectory, snapshot.relativePath);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, snapshot.output);
}
