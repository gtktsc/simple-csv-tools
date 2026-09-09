import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');

describe('closed diagnostic pipes', () => {
  it.each([
    { name: 'source', path: 'src/bin/csvcut.ts', options: ['--import', 'tsx'] },
    { name: 'package', path: 'dist/bin/csvcut.js', options: [] },
  ])('$name CLI handles invalid UTF-8 with closed stderr', async ({ path, options }) => {
    const entrypoint = resolve(root, path);
    const observerScript = `
      import { writeSync } from 'node:fs';
      process.on('uncaughtExceptionMonitor', (error) => {
        writeSync(3, String(error.code ?? error.message));
      });
      process.argv = [process.execPath, ${JSON.stringify(entrypoint)}, '-d', ',', '-c', 'a'];
      await import(${JSON.stringify(pathToFileURL(entrypoint).href)});
    `;
    const child = spawn(
      process.execPath,
      [...options, '--input-type=module', '--eval', observerScript],
      { cwd: root, stdio: ['pipe', 'pipe', 'pipe', 'pipe'] },
    );
    const observer = child.stdio[3];
    assert(child.stdin && child.stdout && child.stderr && observer instanceof Readable);
    let uncaughtErrors = '';
    observer.setEncoding('utf8');
    observer.on('data', (chunk: string) => {
      uncaughtErrors += chunk;
    });
    child.stdin.on('error', () => undefined);
    child.stdout.resume();
    child.stderr.destroy();
    child.stdin.end(Buffer.from([0x61, 0x0a, 0xff, 0x0a]));
    const timer = setTimeout(() => child.kill('SIGKILL'), 3_000);
    try {
      const status = await new Promise<{ code: number | null; signal: string | null }>(
        (resolveExit, reject) => {
          child.once('error', reject);
          child.once('close', (code, signal) => {
            resolveExit({ code, signal });
          });
        },
      );
      expect({ ...status, uncaughtErrors }).toEqual({
        code: 0,
        signal: null,
        uncaughtErrors: '',
      });
    } finally {
      clearTimeout(timer);
    }
  });
});
