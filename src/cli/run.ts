import { basename } from 'node:path';
import { Readable } from 'node:stream';

import { VERSION } from '@package-version';
import { detectArgparseSpecialAction } from '@cli/commands/helpers';
import { CliError, cliErrorStdout, formatCliError } from '@cli/errors';
import { helpTextForCommand } from '@cli/help';
import {
  discardAtomicOutput,
  isBrokenPipe,
  parseGlobalOutputOptions,
  prepareAtomicOutputTarget,
  publishAtomicOutput,
  stageAtomicOutput,
  writeChunk,
} from '@cli/output';
import { expandWindowsArguments } from '@cli/windows-args';
import { cliCommandName } from '@constants/commands';
import type {
  AtomicOutputTarget,
  CliChunk,
  CliResult,
  CliStreamResult,
  CommandHandler,
  StreamingCommandHandler,
} from '@csv-types/cli';

export type {
  CliChunk,
  CliContext,
  CliResult,
  CliStreamResult,
  CommandHandler,
  StreamingCommandHandler,
} from '@csv-types/cli';

let processStdinBuffer: Promise<Buffer | undefined> | undefined;
let processStdinReaders = 0;

const readProcessStdinBuffer = async (): Promise<Buffer | undefined> => {
  if (process.stdin.isTTY) {
    return undefined;
  }

  const chunks: Buffer[] = [];

  processStdinReaders += 1;
  try {
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
  } finally {
    processStdinReaders -= 1;
  }

  return Buffer.concat(chunks);
};

const readProcessStdin = async (): Promise<string | undefined> => {
  processStdinBuffer ??= readProcessStdinBuffer();
  return (await processStdinBuffer)?.toString('utf8');
};

async function* readProcessStdinStream(): AsyncIterable<Uint8Array> {
  if (process.stdin.isTTY) {
    return;
  }
  if (processStdinBuffer) {
    const buffer = await processStdinBuffer;
    if (buffer) {
      yield buffer;
    }
    return;
  }
  processStdinReaders += 1;
  try {
    for await (const chunk of process.stdin) {
      yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    }
  } finally {
    processStdinReaders -= 1;
  }
}

/**
 * Materializes streaming CLI channels for tests and compatibility consumers.
 *
 * Stdout, stderr, and exit status are collected concurrently to prevent stream stalls.
 *
 * @param {CliStreamResult} result - Streaming command result.
 * @returns {Promise<CliResult>} UTF-8 text channels and resolved exit code.
 */
export const collectCliStreamResult = async (result: CliStreamResult): Promise<CliResult> => {
  const [stdout, stderr, exitCode] = await Promise.all([
    collectChunks(result.stdout),
    collectChunks(result.stderr),
    result.exitCode,
  ]);
  return { exitCode, stdout, stderr };
};

const collectChunks = async (chunks: AsyncIterable<CliChunk>): Promise<string> => {
  const buffers: Buffer[] = [];
  for await (const chunk of chunks) {
    buffers.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(buffers).toString('utf8');
};

/**
 * Runs a command against process I/O and atomically publishes file output.
 * Handles Windows expansion, help/version, broken pipes, partial stdout, verbose errors, and exit status.
 *
 * @param {CommandHandler | StreamingCommandHandler} handler - Command implementation.
 * @param {string[]} argv - Raw process arguments excluding executable names.
 * @returns {Promise<void>} Resolves after all output and cleanup complete.
 */
export const runCli = async (
  handler: CommandHandler | StreamingCommandHandler,
  argv = process.argv.slice(2),
): Promise<void> => {
  const command = commandName();
  const commandArgv =
    process.platform === 'win32'
      ? await expandWindowsArguments(argv, { command, cwd: process.cwd(), env: process.env })
      : argv;

  let errorArgv = commandArgv;
  try {
    if (await writeSpecialAction(command, commandArgv)) return;
    const outputOptions = parseGlobalOutputOptions(commandArgv);
    errorArgv = outputOptions.argv;
    const outputTarget =
      outputOptions.output === undefined || outputOptions.output === '-'
        ? undefined
        : await prepareAtomicOutputTarget(outputOptions.output, {
            cwd: process.cwd(),
            force: outputOptions.force,
            mkdir: outputOptions.mkdir,
          });
    const result = await handler(outputOptions.argv, {
      cwd: process.cwd(),
      env: process.env,
      readStdin: readProcessStdin,
      readStdinBuffer: () => {
        processStdinBuffer ??= readProcessStdinBuffer();
        return processStdinBuffer;
      },
      readStdinStream: readProcessStdinStream,
      outputOptions: {
        output: outputOptions.output,
        force: outputOptions.force,
        mkdir: outputOptions.mkdir,
      },
    });

    await writeCliResult(result, outputTarget);
  } catch (error) {
    if (isBrokenPipe(error)) {
      process.exitCode = 0;
      return;
    }
    const exitCode = error instanceof CliError ? error.exitCode : 1;
    const stdout = cliErrorStdout(error);
    if (stdout !== '') {
      try {
        await writeChunk(process.stdout, stdout);
      } catch (outputError) {
        if (!isBrokenPipe(outputError)) throw outputError;
        process.exitCode = 0;
        return;
      }
    }
    try {
      await writeChunk(
        process.stderr,
        formatCliError(error, {
          argv: errorArgv,
          command,
          cwd: process.cwd(),
        }),
      );
      process.exitCode = exitCode;
    } catch (outputError) {
      if (!isBrokenPipe(outputError)) throw outputError;
      process.exitCode = 0;
    }
  }
};

const writeSpecialAction = async (command: string, argv: readonly string[]): Promise<boolean> => {
  const action = detectArgparseSpecialAction(command, argv);
  if (action === 'help') {
    const helpText = helpTextForCommand(command);
    if (helpText === undefined) return false;
    await writeChunk(process.stdout, helpText);
    process.exitCode = 0;
    return true;
  }
  if (action !== 'version') return false;
  await writeChunk(process.stdout, `${command} ${VERSION}\n`);
  process.exitCode = 0;
  return true;
};

const writeCliResult = async (
  result: CliResult | CliStreamResult,
  outputTarget: AtomicOutputTarget | undefined,
): Promise<void> => {
  if (isCliStreamResult(result)) {
    await writeStreamingCliResult(result, outputTarget);
    return;
  }
  await writeBufferedCliResult(result, outputTarget);
};

const writeStreamingCliResult = async (
  result: CliStreamResult,
  outputTarget: AtomicOutputTarget | undefined,
): Promise<void> => {
  let cancelled = false;
  let failure: { error: unknown } | undefined;
  const cancel = (): void => {
    cancelled = true;
    if (processStdinReaders > 0) process.stdin.destroy();
  };
  const fail = (error: unknown): void => {
    failure ??= { error };
    cancel();
  };
  const stdout = ownedChunks(result.stdout, () => cancelled, cancel, fail);
  const stderr = ownedChunks(result.stderr, () => cancelled, cancel, fail);
  const output =
    outputTarget === undefined
      ? writeChunks(process.stdout, stdout, fail).then(() => undefined)
      : stageAtomicOutput(outputTarget, stdout, fail);
  const diagnostics = writeChunks(process.stderr, stderr, fail);
  const status = Promise.resolve(result.exitCode).catch((error: unknown) => {
    fail(error);
    throw error;
  });
  try {
    const [exitCode, staged] = await Promise.all([status, output, diagnostics]);
    await finishAtomicOutput(staged, exitCode);
    process.exitCode = exitCode;
  } catch (error) {
    cancel();
    const [staged] = await Promise.allSettled([
      output,
      diagnostics,
      stdout.return(),
      stderr.return(),
      status,
    ]);
    if (staged.status === 'fulfilled' && staged.value !== undefined) {
      await Promise.allSettled([discardAtomicOutput(staged.value)]);
    }
    throw failure?.error ?? error;
  }
};

async function* ownedChunks(
  chunks: AsyncIterable<CliChunk>,
  cancelled: () => boolean,
  cancel: () => void,
  fail: (error: unknown) => void,
): AsyncGenerator<CliChunk, void> {
  const iterator = chunks[Symbol.asyncIterator]();
  let completed = false;
  try {
    while (!cancelled()) {
      const next = await iterator.next();
      if (next.done) {
        completed = true;
        return;
      }
      if (!cancelled()) yield next.value;
    }
  } catch (error) {
    fail(error);
    throw error;
  } finally {
    if (!completed) {
      cancel();
      await iterator.return?.();
    }
  }
}

const writeBufferedCliResult = async (
  result: CliResult,
  outputTarget: AtomicOutputTarget | undefined,
): Promise<void> => {
  if (outputTarget !== undefined && isPublishableExitCode(result.exitCode)) {
    const staged = await stageAtomicOutput(outputTarget, oneChunk(result.stdout));
    await publishAtomicOutput(staged);
  } else if (result.stdout.length > 0 && outputTarget === undefined) {
    await writeChunk(process.stdout, result.stdout);
  }
  if (result.stderr.length > 0) await writeChunk(process.stderr, result.stderr);
  process.exitCode = result.exitCode;
};

const isCliStreamResult = (result: CliResult | CliStreamResult): result is CliStreamResult => {
  return typeof result.stdout !== 'string';
};

const finishAtomicOutput = async (
  staged: Awaited<ReturnType<typeof stageAtomicOutput>> | undefined,
  exitCode: number,
): Promise<void> => {
  if (staged === undefined) return;
  if (isPublishableExitCode(exitCode)) {
    await publishAtomicOutput(staged);
  } else {
    await discardAtomicOutput(staged);
  }
};

const isPublishableExitCode = (exitCode: number): boolean => exitCode === 0 || exitCode === 3;

const oneChunk = (chunk: CliChunk): AsyncIterable<CliChunk> =>
  Readable.from([chunk]) as AsyncIterable<CliChunk>;

const writeChunks = async (
  stream: NodeJS.WriteStream,
  chunks: AsyncIterable<CliChunk>,
  onError: (error: unknown) => void,
): Promise<void> => {
  for await (const chunk of chunks) {
    try {
      await writeChunk(stream, chunk);
    } catch (error) {
      onError(error);
      throw error;
    }
  }
};

const commandName = (): string => {
  const entryPoint = basename(process.argv[1] ?? '').replace(/\.(?:[cm]?js|ts)$/, '');
  return cliCommandName(entryPoint);
};
