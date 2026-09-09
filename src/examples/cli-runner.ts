import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

import { cliCommandSlug } from '@constants/commands';
import type {
  CliSnapshotExample,
  CliSnapshotResult,
  CliSnapshotRunOptions,
} from '@csv-types/examples';

/** Execute one source CLI entry point with deterministic terminal settings. */
export const runCliSnapshotExample = (
  example: CliSnapshotExample,
  options: CliSnapshotRunOptions = {},
): CliSnapshotResult => {
  const projectRootPath = options.projectRootPath ?? process.cwd();
  const runtime = options.runtime ?? 'source';
  const entryPoint = cliCommandSlug(example.command);
  const binPath =
    runtime === 'source'
      ? resolve(projectRootPath, 'src/bin', `${entryPoint}.ts`)
      : resolve(projectRootPath, 'dist/bin', `${entryPoint}.js`);
  const nodeArguments =
    runtime === 'source'
      ? ['--import', 'tsx', binPath, ...example.args]
      : [binPath, ...example.args];
  const processResult = spawnSync(process.execPath, nodeArguments, {
    cwd: projectRootPath,
    encoding: 'utf8',
    env: {
      ...process.env,
      LC_ALL: 'C',
      NO_COLOR: '1',
      SIMPLE_CSV_TOOLS_ENCODING: 'utf-8-sig',
      TERM: 'dumb',
      TZ: 'UTC',
    },
    input: example.stdin,
  });

  if (processResult.error) {
    throw processResult.error;
  }
  if (processResult.signal) {
    throw new Error(
      `${example.command}: ${example.title} exited from signal ${processResult.signal}`,
    );
  }

  return {
    code: processResult.status,
    stdout: processResult.stdout,
    stderr: processResult.stderr,
  };
};
