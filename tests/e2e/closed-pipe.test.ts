import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const metadata = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  bin: Record<string, string>;
};

const closedPipeResult = async (
  entrypoint: string,
  args: string[],
): Promise<{ exitCode: number | null; stderr: string }> => {
  const child = spawn(process.execPath, [resolve(root, entrypoint), ...args], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  child.stdout.destroy();
  const exitCode = await new Promise<number | null>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('close', resolveExit);
  });
  return { exitCode, stderr };
};

describe('closed stdout pipes', () => {
  it.each(
    Object.entries(metadata.bin).flatMap(([bin, path]) =>
      ['--help', '--version'].map((flag) => [bin, path, flag] as const),
    ),
  )('%s (%s %s) exits quietly', async (_bin, path, flag) => {
    const result = await closedPipeResult(path, [flag]);
    expect(result, flag).toEqual({ exitCode: 0, stderr: '' });
  });

  it('closes a REPL session quietly when stdout closes', async () => {
    const result = await closedPipeResult(metadata.bin['simple-csv-js'], [
      'tests/fixtures/dummy.csv',
    ]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe(
      'simple-csv-js: loaded "tests/fixtures/dummy.csv" as reader. JavaScript REPL; use .exit or Ctrl-D to quit.\n',
    );
  });
});
