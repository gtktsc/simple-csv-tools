import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { CliChunk, CliContext, CliResult, CliStreamResult, CommandHandler } from '@cli/run';

import { VERSION } from '../../src/version.js';

const originalArgv = [...process.argv];
const originalExitCode = process.exitCode;

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  process.argv.splice(0, process.argv.length, ...originalArgv);
  process.exitCode = originalExitCode;
});

const command = (name = 'csvcut'): void => {
  process.argv[1] = `/tmp/${name}.ts`;
  process.exitCode = undefined;
};

const captureWrites = (stream: NodeJS.WriteStream, chunks: Buffer[], writable = true): void => {
  vi.spyOn(stream, 'write').mockImplementation((chunk: Uint8Array | string) => {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
    return writable;
  });
};

const fakeStdin = (values: Iterable<string | Uint8Array>, isTTY = false): typeof process.stdin => {
  const stream = Readable.from(values);
  Object.defineProperty(stream, 'isTTY', { configurable: true, value: isTTY });
  return stream as unknown as typeof process.stdin;
};

async function* chunks(values: readonly CliChunk[]): AsyncIterable<CliChunk> {
  for (const value of values) {
    yield value;
  }
}

describe('runCli', () => {
  it('writes buffered stdout and stderr and preserves handler context', async () => {
    command();
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    captureWrites(process.stderr, stderr);
    let receivedContext: CliContext | undefined;
    const handler: CommandHandler = (argv, context): CliResult => {
      expect(argv).toEqual(['-c', 'name']);
      receivedContext = context;
      return { exitCode: 3, stdout: 'rows\n', stderr: 'warning\n' };
    };
    const { runCli } = await import('@cli/run');

    await runCli(handler, ['-c', 'name']);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('rows\n');
    expect(Buffer.concat(stderr).toString('utf8')).toBe('warning\n');
    expect(receivedContext?.cwd).toBe(process.cwd());
    expect(receivedContext?.env).toBe(process.env);
    expect(receivedContext?.readStdin).toBeTypeOf('function');
    expect(receivedContext?.readStdinBuffer).toBeTypeOf('function');
    expect(receivedContext?.readStdinStream).toBeTypeOf('function');
    expect(process.exitCode).toBe(3);
  });

  it('does not write empty buffered output', async () => {
    command();
    const stdoutWrite = vi.spyOn(process.stdout, 'write');
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    const { runCli } = await import('@cli/run');

    await runCli(() => ({ exitCode: 0, stdout: '', stderr: '' }), []);

    expect(stdoutWrite).not.toHaveBeenCalled();
    expect(stderrWrite).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('writes streaming text and binary chunks while awaiting exit code', async () => {
    command();
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    captureWrites(process.stderr, stderr);
    const { runCli } = await import('@cli/run');
    const result: CliStreamResult = {
      exitCode: Promise.resolve(4),
      stdout: chunks(['a', Uint8Array.from([0x62, 0x0a])]),
      stderr: chunks([Uint8Array.from([0x65]), 'rr\n']),
    };

    await runCli(() => result, []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('ab\n');
    expect(Buffer.concat(stderr).toString('utf8')).toBe('err\n');
    expect(process.exitCode).toBe(4);
  });

  it('waits for drain after output backpressure', async () => {
    command();
    const written: Buffer[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: Uint8Array | string) => {
      written.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
      queueMicrotask(() => process.stdout.emit('drain'));
      return false;
    });
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    const { runCli } = await import('@cli/run');

    await runCli(() => ({ exitCode: 0, stdout: 'blocked\n', stderr: '' }), []);

    expect(Buffer.concat(written).toString('utf8')).toBe('blocked\n');
    expect(stderrWrite).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it('formats ordinary and CLI errors with their exit codes', async () => {
    command();
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    captureWrites(process.stderr, stderr);
    const { runCli } = await import('@cli/run');
    const { CliError, withCliErrorStdout } = await import('@cli/errors');

    await runCli(() => {
      throw new Error('ordinary failure');
    }, []);
    expect(Buffer.concat(stderr).toString('utf8')).toBe('ordinary failure\n');
    expect(process.exitCode).toBe(1);

    stderr.length = 0;
    await runCli(() => {
      throw new CliError('argument failure', 7);
    }, []);
    expect(Buffer.concat(stderr).toString('utf8')).toBe('argument failure\n');
    expect(process.exitCode).toBe(7);

    stderr.length = 0;
    await runCli(() => {
      throw withCliErrorStdout(new Error('partial failure'), 'partial\n');
    }, []);
    expect(Buffer.concat(stdout).toString('utf8')).toBe('partial\n');
    expect(Buffer.concat(stderr).toString('utf8')).toBe('partial failure\n');
  });

  it('treats handler and output EPIPE failures as successful termination', async () => {
    command();
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    const { runCli } = await import('@cli/run');
    const brokenPipe = Object.assign(new Error('broken pipe'), { code: 'EPIPE' });

    await runCli(() => {
      throw brokenPipe;
    }, []);
    expect(process.exitCode).toBe(0);
    expect(stderrWrite).not.toHaveBeenCalled();

    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw brokenPipe;
    });
    await runCli(() => ({ exitCode: 9, stdout: 'output', stderr: '' }), []);
    expect(process.exitCode).toBe(0);
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it('preserves EPIPE while cancelling a csvclean producer reading live stdin', async () => {
    command();
    const stdin = new PassThrough();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(stdin as unknown as typeof process.stdin);
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw Object.assign(new Error('closed output'), { code: 'EPIPE' });
    });
    const stderr: Buffer[] = [];
    captureWrites(process.stderr, stderr);
    const { csvcleanStream } = await import('@cli/commands/csvclean');
    const { runCli } = await import('@cli/run');
    stdin.write('a,b\n1,2\n');
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        runCli(csvcleanStream, ['-d', ',', '--length-mismatch']),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('cancelled runner did not settle'));
          }, 1_000);
        }),
      ]);
      expect(stdin.destroyed).toBe(true);
      expect(process.exitCode).toBe(0);
      expect(Buffer.concat(stderr).toString('utf8')).toBe('');
    } finally {
      if (timer) clearTimeout(timer);
      stdin.destroy();
    }
  });

  it('prints canonical help and version without invoking handler', async () => {
    command();
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const handler = vi.fn<CommandHandler>(() => ({ exitCode: 9, stdout: 'bad', stderr: '' }));
    const { runCli } = await import('@cli/run');
    const { helpTextForCommand } = await import('@cli/help');

    await runCli(handler, ['--he']);
    expect(Buffer.concat(stdout).toString('utf8')).toBe(helpTextForCommand('csvcut'));
    expect(handler).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);

    stdout.length = 0;
    await runCli(handler, ['-vV']);
    expect(Buffer.concat(stdout).toString('utf8')).toBe(`simple-csv-cut ${VERSION}\n`);
    expect(handler).not.toHaveBeenCalled();
    expect(process.exitCode).toBe(0);
  });

  it.each(['--help', '--version'])('handles a closed stdout pipe for %s', async (flag) => {
    command();
    const handler = vi.fn<CommandHandler>();
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      queueMicrotask(() => {
        process.stdout.emit('error', Object.assign(new Error('closed pipe'), { code: 'EPIPE' }));
      });
      return false;
    });
    const { runCli } = await import('@cli/run');

    await runCli(handler, [flag]);

    expect(process.exitCode).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it('handles a closed stdout pipe while reporting partial failure output', async () => {
    command();
    const stderrWrite = vi.spyOn(process.stderr, 'write');
    const { runCli } = await import('@cli/run');
    const { withCliErrorStdout } = await import('@cli/errors');
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw Object.assign(new Error('closed pipe'), { code: 'EPIPE' });
    });

    await runCli(() => {
      throw withCliErrorStdout(new Error('parse failed'), 'partial\n');
    }, []);

    expect(process.exitCode).toBe(0);
    expect(stderrWrite).not.toHaveBeenCalled();
  });

  it('preserves other stream errors while reporting partial failure output', async () => {
    command();
    const { runCli } = await import('@cli/run');
    const { withCliErrorStdout } = await import('@cli/errors');
    const failure = Object.assign(new Error('output failed'), { code: 'EIO' });
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {
      throw failure;
    });

    await expect(
      runCli(() => {
        throw withCliErrorStdout(new Error('parse failed'), 'partial\n');
      }, []),
    ).rejects.toBe(failure);
  });

  it('passes unknown-command help through when no canonical help exists', async () => {
    command('custom-command');
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const handler = vi.fn<CommandHandler>(() => ({ exitCode: 5, stdout: 'custom\n', stderr: '' }));
    const { runCli } = await import('@cli/run');

    await runCli(handler, ['--help']);

    expect(handler).toHaveBeenCalledOnce();
    expect(Buffer.concat(stdout).toString('utf8')).toBe('custom\n');
    expect(process.exitCode).toBe(5);
  });

  it('shares buffered stdin across text, buffer, and stream readers', async () => {
    command();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(fakeStdin(['alpha', Buffer.from(' beta')]));
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const { runCli } = await import('@cli/run');

    await runCli(async (_argv, context) => {
      const text = await context.readStdin?.();
      const buffer = await context.readStdinBuffer?.();
      const streamed: Buffer[] = [];
      for await (const chunk of context.readStdinStream?.() ?? []) {
        streamed.push(Buffer.from(chunk));
      }
      return {
        exitCode: 0,
        stdout: `${text}|${buffer?.toString('utf8')}|${Buffer.concat(streamed).toString('utf8')}`,
        stderr: '',
      };
    }, []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('alpha beta|alpha beta|alpha beta');
  });

  it('streams stdin directly and normalizes string chunks to buffers', async () => {
    command();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(fakeStdin(['one', Buffer.from('two')]));
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const { runCli } = await import('@cli/run');

    await runCli(async (_argv, context) => {
      const streamed: Buffer[] = [];
      for await (const chunk of context.readStdinStream?.() ?? []) {
        streamed.push(Buffer.from(chunk));
      }
      return { exitCode: 0, stdout: Buffer.concat(streamed).toString('utf8'), stderr: '' };
    }, []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('onetwo');
  });

  it('returns no stdin data for TTY input', async () => {
    command();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(fakeStdin([], true));
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const { runCli } = await import('@cli/run');

    await runCli(async (_argv, context) => {
      const text = await context.readStdin?.();
      const buffer = await context.readStdinBuffer?.();
      let streamedBytes = 0;
      for await (const chunk of context.readStdinStream?.() ?? []) {
        streamedBytes += chunk.byteLength;
      }
      return {
        exitCode: 0,
        stdout: `${String(text)}|${String(buffer)}|${String(streamedBytes)}`,
        stderr: '',
      };
    }, []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('undefined|undefined|0');
  });

  it('does not iterate a TTY stdin stream', async () => {
    command();
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(fakeStdin([], true));
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const { runCli } = await import('@cli/run');

    await runCli(async (_argv, context) => {
      let streamedBytes = 0;
      for await (const chunk of context.readStdinStream?.() ?? []) {
        streamedBytes += chunk.byteLength;
      }
      return { exitCode: 0, stdout: String(streamedBytes), stderr: '' };
    }, []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('0');
  });

  it('expands Windows arguments before invoking the handler', async () => {
    command();
    const original = process.env.SIMPLE_CSV_TOOLS_TEST_ARGUMENT;
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);

    try {
      process.env.SIMPLE_CSV_TOOLS_TEST_ARGUMENT = 'expanded.csv';
      const { runCli } = await import('@cli/run');
      await runCli(
        (argv) => ({ exitCode: 0, stdout: argv.join(','), stderr: '' }),
        ['$SIMPLE_CSV_TOOLS_TEST_ARGUMENT'],
      );
    } finally {
      if (original === undefined) {
        delete process.env.SIMPLE_CSV_TOOLS_TEST_ARGUMENT;
      } else {
        process.env.SIMPLE_CSV_TOOLS_TEST_ARGUMENT = original;
      }
    }

    expect(Buffer.concat(stdout).toString('utf8')).toBe('expanded.csv');
  });

  it('filters through the Windows runner with a literal regex matching existing dotfiles', async () => {
    command('csvgrep');
    const cwd = await mkdtemp(join(tmpdir(), 'simple-csv-tools-run-windows-'));
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    captureWrites(process.stderr, stderr);
    try {
      await writeFile(join(cwd, '.hidden'), 'hidden\n');
      await writeFile(join(cwd, 'input.csv'), 'name\nAda\nGrace\n');
      const { runCli } = await import('@cli/run');
      const { csvgrepStream } = await import('@cli/commands/csvgrep');
      vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
      vi.spyOn(process, 'cwd').mockReturnValue(cwd);

      await runCli(csvgrepStream, ['-c', '1', '-r', '.*', '*.csv']);

      expect(process.exitCode).toBe(0);
      expect(Buffer.concat(stdout).toString('utf8')).toBe('name\nAda\nGrace\n');
      expect(Buffer.concat(stderr).toString('utf8')).toBe('');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('uses an empty command name when argv has no executable', async () => {
    process.argv.splice(1);
    process.exitCode = undefined;
    const stdout: Buffer[] = [];
    captureWrites(process.stdout, stdout);
    const { runCli } = await import('@cli/run');

    await runCli(() => ({ exitCode: 0, stdout: 'ok', stderr: '' }), []);

    expect(Buffer.concat(stdout).toString('utf8')).toBe('ok');
  });
});
