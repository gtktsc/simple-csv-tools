import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const metadata = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')) as {
  bin: Record<string, string>;
};

const startCommand = (name: string, args: string[]): ChildProcessWithoutNullStreams => {
  const child = spawn(process.execPath, [resolve(root, metadata.bin[name]), ...args], {
    cwd: root,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.on('error', () => undefined);
  return child;
};

const waitForExit = async (
  child: ChildProcessWithoutNullStreams,
): Promise<{ exitCode: number | null; timedOut: boolean }> => {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill('SIGKILL');
  }, 3_000);
  try {
    const exitCode = await new Promise<number | null>((resolveExit, reject) => {
      child.once('error', reject);
      child.once('close', resolveExit);
    });
    return { exitCode, timedOut };
  } finally {
    clearTimeout(timer);
    child.stdin.destroy();
  }
};

describe('stream cancellation', () => {
  it.each([
    ['simple-csv-cut', ['-d', ',', '-c', 'a']],
    ['simple-csv-grep', ['-d', ',', '-c', 'a', '-m', '1']],
    ['simple-csv-format', ['-d', ',']],
    ['simple-csv-clean', ['-d', ',', '--length-mismatch']],
  ] as const)('%s exits after stdout closes while stdin remains open', async (name, args) => {
    const child = startCommand(name, [...args]);
    let stderr = '';
    let moreInput: NodeJS.Timeout | undefined;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.stdout.once('data', () => {
      child.stdout.destroy();
      moreInput = setTimeout(() => child.stdin.write('1,2\n'.repeat(400)), 40);
    });
    child.stdin.write('a,b\n1,2\n');
    try {
      expect(await waitForExit(child)).toEqual({ exitCode: 0, timedOut: false });
      expect(stderr).toBe('');
    } finally {
      if (moreInput) clearTimeout(moreInput);
    }
  });

  it('removes staged output after stderr closes during csvclean', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-cancel-'));
    const child = startCommand('simple-csv-clean', [
      '-d',
      ',',
      '--length-mismatch',
      '--output',
      join(directory, 'result.csv'),
    ]);
    let moreInput: NodeJS.Timeout | undefined;
    child.stdout.resume();
    child.stderr.once('data', () => {
      child.stderr.destroy();
      moreInput = setTimeout(() => child.stdin.end('1\n'.repeat(400)), 40);
    });
    child.stdin.write('a,b\n1\n');
    try {
      expect(await waitForExit(child)).toEqual({ exitCode: 0, timedOut: false });
      expect(await readdir(directory)).toEqual([]);
    } finally {
      if (moreInput) clearTimeout(moreInput);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
