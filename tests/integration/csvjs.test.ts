import { PassThrough, Writable } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { csvjs, runCsvjsProcess } from '@cli/commands/csvjs';

import { VERSION } from '../../src/version.js';
import { fixturePath, runCommand } from '../helpers/run-command.js';

afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

describe('csvjs', () => {
  it('evaluates arbitrary JavaScript against dictionary rows', async () => {
    const result = await runCommand(csvjs, ['--dict', fixturePath('dummy.csv')], {
      stdin:
        'const row = reader.next().value\nrow\nObject.values(row).map(Number).reduce((sum, value) => sum + value, 0)\n',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("{ a: '1', b: '2', c: '3' }");
    expect(result.stdout).toContain('6');
    expect(result.stderr).toContain('JavaScript REPL');
  });

  it('supports multiline JavaScript with native table objects', async () => {
    const result = await runCommand(csvjs, ['--typed', fixturePath('dummy.csv')], {
      stdin:
        "const names = table.columnNames.map((name) => {\n  return name.toUpperCase();\n});\nnames.join('-')\n",
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("'A-B-C'");
  });

  it('reads REPL source lazily and exposes iterable reader state', async () => {
    const result = await runCommand(csvjs, [fixturePath('dummy.csv')], {
      readStdin: async () => 'reader.lineNumber\n[...reader]\nreader.next()\nexit()\n',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('0');
    expect(result.stdout).toContain("[ [ 'a', 'b', 'c' ], [ '1', '2', '3' ] ]");
    expect(result.stdout).toContain('{ done: true, value: undefined }');
  });

  it('supports no-header readers and no-inference table types', async () => {
    const reader = await runCommand(csvjs, ['--no-header-row', fixturePath('dummy.csv')], {
      stdin: '[...reader]\n',
    });
    const table = await runCommand(csvjs, ['--typed', '--no-inference', fixturePath('dummy.csv')], {
      stdin: 'console.log(table.columnTypes)\nquit()\n',
    });

    expect(reader.stdout).toContain("[ [ 'a', 'b', 'c' ], [ '1', '2', '3' ] ]");
    expect(table.stdout).toContain("[ 'text', 'text', 'text' ]");
  });

  it('fills missing dictionary and table cells from ragged input', async () => {
    const dict = await runCommand(csvjs, ['--dict', fixturePath('ragged.csv')], {
      stdin: 'reader.next().value\n',
    });
    const table = await runCommand(csvjs, ['--typed', fixturePath('ragged.csv')], {
      stdin: 'table.rows[0]\n',
    });
    const emptyRepl = await runCommand(csvjs, [fixturePath('dummy.csv')]);

    expect(dict.stdout).toContain("{ a: '1', b: '2', c: '' }");
    expect(table.stdout).toContain("{ a: '1', b: '2', c: '' }");
    expect(emptyRepl).toMatchObject({ exitCode: 0 });
  });

  it.each([
    { handler: csvjs, args: [] as string[], message: 'STDIN is reserved for the REPL' },
    { handler: csvjs, args: ['-'] as string[], message: 'STDIN is reserved for the REPL' },
    {
      handler: csvjs,
      args: ['--dict', '--no-header-row', fixturePath('dummy.csv')],
      message: '--dict requires a header row',
    },
  ])('rejects invalid interactive input: $message', async ({ handler, args, message }) => {
    const result = await runCommand(handler, args);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(message);
  });

  it('handles process version, help, and parser failures', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stdout.push(String(chunk));
      return true;
    });
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    });

    await runCsvjsProcess(['--version']);
    await runCsvjsProcess(['--help']);
    await runCsvjsProcess(['tests/fixtures/does-not-exist.csv']);
    expect(process.exitCode).toBe(1);
    await runCsvjsProcess([]);

    expect(stdout.join('')).toContain(`simple-csv-js ${VERSION}`);
    expect(stdout.join('')).toContain('Usage: simple-csv-js [options] FILE');
    expect(stderr.join('')).toContain('STDIN is reserved for the REPL');
    expect(process.exitCode).toBe(2);
  });

  it('runs the process REPL to EOF with injectable process streams', async () => {
    const stdinDescriptor = Object.getOwnPropertyDescriptor(process, 'stdin');
    const stdoutDescriptor = Object.getOwnPropertyDescriptor(process, 'stdout');
    const stderrDescriptor = Object.getOwnPropertyDescriptor(process, 'stderr');
    const input = new PassThrough();
    const output = new PassThrough();
    const error = new PassThrough();
    let stderr = '';
    error.setEncoding('utf8');
    error.on('data', (chunk: string) => {
      stderr += chunk;
    });
    input.end();
    Object.assign(input, { isTTY: true });
    Object.assign(output, { isTTY: true });

    Object.defineProperties(process, {
      stdin: { configurable: true, value: input },
      stdout: { configurable: true, value: output },
      stderr: { configurable: true, value: error },
    });
    try {
      await runCsvjsProcess([fixturePath('dummy.csv')]);
    } finally {
      if (stdinDescriptor) Object.defineProperty(process, 'stdin', stdinDescriptor);
      if (stdoutDescriptor) Object.defineProperty(process, 'stdout', stdoutDescriptor);
      if (stderrDescriptor) Object.defineProperty(process, 'stderr', stderrDescriptor);
    }

    expect(process.exitCode).toBe(0);
    expect(stderr).toContain('loaded');
  });

  it.each(['--help', '--version'])('handles a closed stdout pipe for %s', async (flag) => {
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      queueMicrotask(() => {
        process.stdout.emit('error', Object.assign(new Error('closed pipe'), { code: 'EPIPE' }));
      });
      return false;
    });

    await runCsvjsProcess([flag]);

    expect(process.exitCode).toBe(0);
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it.each([
    ['EPIPE', 0],
    ['EIO', 1],
  ])('cleans up the REPL after an output %s error', async (code, exitCode) => {
    const input = new PassThrough();
    const output = new Writable({
      write: (_chunk, _encoding, callback) => {
        callback(Object.assign(new Error('output failed'), { code }));
      },
    });
    let stderr = '';
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
    vi.spyOn(process, 'stdout', 'get').mockReturnValue(output as unknown as typeof process.stdout);
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array) => {
      stderr += String(chunk);
      return true;
    });

    await runCsvjsProcess([fixturePath('dummy.csv')]);

    expect(process.exitCode).toBe(exitCode);
    expect(stderr).toContain('loaded');
    if (code === 'EPIPE') expect(stderr).not.toContain('output failed');
    else expect(stderr).toContain('output failed');
    expect(input.isPaused()).toBe(true);
    expect(output.listenerCount('error')).toBe(0);
    input.destroy();
    output.destroy();
  });
});
