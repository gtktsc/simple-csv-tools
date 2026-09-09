import fs, {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { helpTextForCommand } from '@cli/help';
import {
  createAtomicOutputWriter,
  parseGlobalOutputOptions,
  prepareAtomicOutputTarget,
  publishAtomicOutput,
  stageAtomicOutput,
} from '@cli/output';
import type { CliChunk, CliStreamResult, CommandHandler } from '@cli/run';
import { CLI_COMMANDS } from '@constants/commands';

const originalArgv = [...process.argv];
const originalExitCode = process.exitCode;
const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  vi.resetModules();
  process.argv.splice(0, process.argv.length, ...originalArgv);
  process.exitCode = originalExitCode;
  await Promise.all(
    temporaryDirectories.splice(0).map(async (directory) => {
      await import('node:fs/promises').then(({ rm }) => rm(directory, { recursive: true }));
    }),
  );
});

const tempDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-output-'));
  temporaryDirectories.push(directory);
  return directory;
};

const command = (): void => {
  process.argv[1] = '/tmp/csvcut.ts';
  process.exitCode = undefined;
};

async function* chunks(values: readonly CliChunk[]): AsyncIterable<CliChunk> {
  for (const value of values) yield value;
}

describe('global output options', () => {
  it('recognizes only exact options before --', () => {
    expect(
      parseGlobalOutputOptions([
        '--verb',
        '--ver',
        '--no',
        '-abc',
        '--out',
        '--output=result.csv',
        '--force',
        '--mkdir',
        '--',
        '--output',
        'literal.csv',
      ]),
    ).toEqual({
      argv: ['--verb', '--ver', '--no', '-abc', '--out', '--', '--output', 'literal.csv'],
      output: 'result.csv',
      force: true,
      mkdir: true,
    });
  });

  it('rejects missing, empty, and duplicate output values', () => {
    expect(() => parseGlobalOutputOptions(['--output'])).toThrow('expected one argument');
    expect(() => parseGlobalOutputOptions(['--output', '--force'])).toThrow(
      'expected one argument',
    );
    expect(() => parseGlobalOutputOptions(['--output='])).toThrow('must not be empty');
    expect(() => parseGlobalOutputOptions(['--output', 'a', '--output=b'])).toThrow(
      'specified once',
    );
  });

  it('atomically writes buffered output and creates directories on request', async () => {
    command();
    const directory = await tempDirectory();
    const target = join(directory, 'nested', 'result.csv');
    const stdout = vi.spyOn(process.stdout, 'write');
    const handler = vi.fn<CommandHandler>((argv) => {
      expect(argv).toEqual(['-c', 'name']);
      return { exitCode: 0, stdout: 'name\nAda\n', stderr: '' };
    });
    const { runCli } = await import('@cli/run');

    await runCli(handler, ['-c', 'name', '--output', target, '--mkdir']);

    expect(await readFile(target, 'utf8')).toBe('name\nAda\n');
    expect(stdout).not.toHaveBeenCalled();
    expect(handler).toHaveBeenCalledOnce();
    expect(await readdir(join(directory, 'nested'))).toEqual(['result.csv']);
    expect(process.exitCode).toBe(0);
  });

  it('rejects an existing file before invoking the handler', async () => {
    command();
    const directory = await tempDirectory();
    const target = join(directory, 'result.csv');
    await writeFile(target, 'old');
    const stderr: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    const handler = vi.fn<CommandHandler>(() => ({ exitCode: 0, stdout: 'new', stderr: '' }));
    const { runCli } = await import('@cli/run');

    await runCli(handler, ['--output', target]);

    expect(handler).not.toHaveBeenCalled();
    expect(await readFile(target, 'utf8')).toBe('old');
    expect(stderr.join('')).toContain('already exists');
    expect(process.exitCode).toBe(2);
  });

  it('replaces a symlink entry with --force without writing through it', async () => {
    command();
    const directory = await tempDirectory();
    const linked = join(directory, 'linked.csv');
    const target = join(directory, 'result.csv');
    await writeFile(linked, 'linked-old');
    await symlink(linked, target);
    const { runCli } = await import('@cli/run');

    await runCli(
      () => ({ exitCode: 0, stdout: 'new', stderr: '' }),
      ['--output', target, '--force'],
    );

    expect(await readFile(linked, 'utf8')).toBe('linked-old');
    expect(await readFile(target, 'utf8')).toBe('new');
    expect((await stat(target)).isFile()).toBe(true);
  });

  it('does not publish a staged stream after technical failure', async () => {
    command();
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const directory = await tempDirectory();
    const target = join(directory, 'result.csv');
    const result: CliStreamResult = {
      exitCode: 1,
      stdout: chunks(['partial\n']),
      stderr: chunks(['failure\n']),
    };
    const { runCli } = await import('@cli/run');

    await runCli(() => result, ['--output', target]);

    await expect(readFile(target, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readdir(directory)).toEqual([]);
    expect(process.exitCode).toBe(1);
  });

  it('publishes a successful staged stream', async () => {
    command();
    const directory = await tempDirectory();
    const target = join(directory, 'result.csv');
    const result: CliStreamResult = {
      exitCode: Promise.resolve(0),
      stdout: chunks(['a\n', '1\n']),
      stderr: chunks([]),
    };
    const { runCli } = await import('@cli/run');

    await runCli(() => result, ['--output', target]);

    expect(await readFile(target, 'utf8')).toBe('a\n1\n');
    expect(process.exitCode).toBe(0);
  });

  it('discards staged output when diagnostics fail after stdout completes', async () => {
    command();
    const directory = await tempDirectory();
    const failure = new Error('diagnostics failed');
    let finishStdout!: () => void;
    const stdoutFinished = new Promise<void>((resolve) => {
      finishStdout = resolve;
    });
    const stderr: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    const result: CliStreamResult = {
      exitCode: 0,
      stdout: (async function* () {
        yield 'partial\n';
        finishStdout();
      })(),
      stderr: (async function* () {
        yield await stdoutFinished.then(() => {
          throw failure;
        });
      })(),
    };
    const { runCli } = await import('@cli/run');

    await runCli(() => result, ['--output', join(directory, 'result.csv')]);
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });

    expect(await readdir(directory)).toEqual([]);
    expect(stderr.join('')).toBe('diagnostics failed\n');
    expect(process.exitCode).toBe(1);
  });

  it('cleans up output when the deferred exit status rejects', async () => {
    command();
    const directory = await tempDirectory();
    const stderr: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    const { runCli } = await import('@cli/run');

    await runCli(
      () => ({
        exitCode: Promise.reject(new Error('status failed')),
        stdout: chunks(['partial\n']),
        stderr: chunks([]),
      }),
      ['--output', join(directory, 'result.csv')],
    );

    expect(await readdir(directory)).toEqual([]);
    expect(stderr.join('')).toBe('status failed\n');
    expect(process.exitCode).toBe(1);
  });

  it('settles deferred diagnostics when output creation fails before the first chunk', async () => {
    command();
    const directory = await tempDirectory();
    const parent = join(directory, 'output');
    await mkdir(parent);
    const stderr: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    const { in2csvStream } = await import('@cli/commands/in2csv');
    const { runCli } = await import('@cli/run');
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        runCli(
          async (_argv, context) => {
            await rm(parent, { recursive: true });
            return in2csvStream(['-f', 'csv', '-I', '-y', '0'], {
              ...context,
              stdin: 'name\nAda\n',
            });
          },
          ['--output', join(parent, 'result.csv')],
        ),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('output cleanup did not settle'));
          }, 1_000);
        }),
      ]);
      expect(process.exitCode).toBe(1);
      expect(stderr.join('')).toContain('ENOENT');
      expect(await readdir(directory)).toEqual([]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  });

  it('removes partial staging after the source fails', async () => {
    const directory = await tempDirectory();
    const failure = new Error('source failed');
    const onError = vi.fn();

    await expect(
      stageAtomicOutput(
        { path: join(directory, 'result.csv'), force: false },
        (async function* () {
          yield 'partial\n';
          throw failure;
        })(),
        onError,
      ),
    ).rejects.toBe(failure);

    expect(onError).toHaveBeenCalledWith(failure);
    expect(await readdir(directory)).toEqual([]);
  });

  it('keeps stdout behavior for --output - and help', async () => {
    command();
    const stdout: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout.push(String(chunk));
      return true;
    });
    const handler = vi.fn<CommandHandler>(() => ({ exitCode: 0, stdout: 'data\n', stderr: '' }));
    const { runCli } = await import('@cli/run');
    const { helpTextForCommand } = await import('@cli/help');

    await runCli(handler, ['--output', '-']);
    expect(stdout.join('')).toBe('data\n');

    stdout.length = 0;
    await runCli(handler, ['--help', '--output', 'ignored.csv']);
    expect(stdout.join('')).toBe(helpTextForCommand('csvcut'));
    expect(handler).toHaveBeenCalledOnce();
  });

  it('documents output for all 13 runner commands and excludes simple-csv-js', async () => {
    const contract = JSON.parse(
      await readFile(join(process.cwd(), 'schema/commands.json'), 'utf8'),
    ) as { runnerActions: { commands: string[]; longOptionAbbreviation: boolean } };
    const expected = CLI_COMMANDS.filter((name) => name !== 'simple-csv-js').sort();

    expect(contract.runnerActions.commands.sort()).toEqual(expected);
    expect(contract.runnerActions.longOptionAbbreviation).toBe(false);
    for (const commandName of expected) {
      expect(helpTextForCommand(commandName)).toContain('--output PATH');
    }
    expect(helpTextForCommand('simple-csv-js')).toBeUndefined();
  });

  it('keeps parsed legacy verbose state after global option extraction', async () => {
    command();
    const stderr: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr.push(String(chunk));
      return true;
    });
    const { recordCliVerbose } = await import('@cli/errors');
    const handler: CommandHandler = (argv) => {
      recordCliVerbose(argv, true);
      throw new Error('verbose failure');
    };
    const { runCli } = await import('@cli/run');

    await runCli(handler, ['--verb']);

    expect(stderr.join('')).toMatch(/^verbose failure\n\s+at\s/m);
    expect(process.exitCode).toBe(1);
  });

  it('rejects non-directory parents and directory output targets', async () => {
    const directory = await tempDirectory();
    const parentFile = join(directory, 'parent');
    await writeFile(parentFile, 'file');
    await expect(
      prepareAtomicOutputTarget(join(parentFile, 'result.csv'), {
        cwd: directory,
        force: false,
        mkdir: false,
      }),
    ).rejects.toThrow('output parent is not a directory');
    await expect(
      prepareAtomicOutputTarget(directory, { cwd: directory, force: true, mkdir: false }),
    ).rejects.toThrow('output path is a directory');
  });

  it('rejects missing output parents and filesystem lookup errors', async () => {
    const directory = await tempDirectory();
    await expect(
      prepareAtomicOutputTarget(join(directory, 'missing', 'result.csv'), {
        cwd: directory,
        force: false,
        mkdir: false,
      }),
    ).rejects.toThrow('output parent does not exist; use --mkdir');
    const failure = Object.assign(new Error('output lookup failed'), { code: 'EIO' });
    vi.spyOn(fs, 'lstat').mockRejectedValueOnce(failure);
    syncBuiltinESMExports();
    await expect(
      prepareAtomicOutputTarget('result.csv', {
        cwd: directory,
        force: false,
        mkdir: false,
      }),
    ).rejects.toBe(failure);
  });

  it('closes atomic writers exactly once', async () => {
    const directory = await tempDirectory();
    const target = await prepareAtomicOutputTarget('result.csv', {
      cwd: directory,
      force: false,
      mkdir: false,
    });
    const writer = await createAtomicOutputWriter(target);
    await writer.write('value\n');
    const staged = await writer.finish();
    await expect(writer.write('late\n')).rejects.toThrow('atomic output writer is closed');
    await expect(writer.finish()).rejects.toThrow('atomic output writer is closed');
    await publishAtomicOutput(staged);
    expect(await readFile(target.path, 'utf8')).toBe('value\n');
  });

  it('rejects a publication race without clobbering the winner', async () => {
    const directory = await tempDirectory();
    const target = await prepareAtomicOutputTarget('result.csv', {
      cwd: directory,
      force: false,
      mkdir: false,
    });
    const staged = await stageAtomicOutput(target, chunks(['ours\n']));
    await writeFile(target.path, 'winner\n');
    await expect(publishAtomicOutput(staged)).rejects.toThrow('output already exists');
    expect(await readFile(target.path, 'utf8')).toBe('winner\n');
  });

  it('preserves generic publication and cleanup failures', async () => {
    const directory = await tempDirectory();
    const targetPath = join(directory, 'result.csv');
    const temporaryPath = join(directory, 'staged.csv');
    await writeFile(temporaryPath, 'value\n');
    const failure = Object.assign(new Error('output publication failed'), { code: 'EIO' });
    vi.spyOn(fs, 'rename').mockRejectedValue(failure);
    syncBuiltinESMExports();

    await expect(
      publishAtomicOutput({ path: targetPath, temporaryPath, force: true }),
    ).rejects.toBe(failure);
    expect(await readdir(directory)).toEqual([]);

    await writeFile(temporaryPath, 'value\n');
    const cleanupFailure = Object.assign(new Error('output cleanup failed'), { code: 'EACCES' });
    vi.spyOn(fs, 'unlink').mockRejectedValueOnce(cleanupFailure);
    syncBuiltinESMExports();
    await expect(
      publishAtomicOutput({ path: targetPath, temporaryPath, force: true }),
    ).rejects.toBe(cleanupFailure);
    expect(await readFile(temporaryPath, 'utf8')).toBe('value\n');
  });
});
