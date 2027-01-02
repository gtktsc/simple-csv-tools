import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CliError, cliErrorStdout, formatCliError } from '@cli/errors';
import {
  type CliContext,
  type CliResult,
  type CliStreamResult,
  collectCliStreamResult,
  type CommandHandler,
  type StreamingCommandHandler,
} from '@cli/run';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const repoRoot = resolve(__dirname, '../..');

export const runCommand = async (
  handler: CommandHandler,
  argv: string[],
  context: Partial<CliContext> = {},
): Promise<CliResult> => {
  const cwd = context.cwd ?? repoRoot;
  try {
    return await handler(argv, {
      cwd,
      env: {
        ...process.env,
        ...context.env,
      },
      stdin: context.stdin,
      stdinBuffer: context.stdinBuffer,
      readStdin: context.readStdin,
      readStdinBuffer: context.readStdinBuffer,
      readStdinStream: context.readStdinStream,
      outputOptions: context.outputOptions,
    });
  } catch (error) {
    return {
      exitCode: error instanceof CliError ? error.exitCode : 1,
      stdout: cliErrorStdout(error),
      stderr: formatCliError(error, {
        argv,
        command: commandName(handler),
        cwd,
      }),
    };
  }
};

/** Runs a handler the way its executable does, with text on stdin. */
export const runWithStdin = (
  handler: CommandHandler | StreamingCommandHandler,
  argv: string[],
  stdin = '',
): Promise<CliResult> => {
  const bytes = Buffer.from(stdin);
  return runCommand(
    async (args, context) => {
      const result = await handler(args, context);
      return typeof result.stdout === 'string'
        ? (result as CliResult)
        : collectCliStreamResult(result as CliStreamResult);
    },
    argv,
    {
      readStdin: () => Promise.resolve(stdin),
      readStdinBuffer: () => Promise.resolve(bytes),
      async *readStdinStream() {
        yield await Promise.resolve(bytes);
      },
    },
  );
};

export const fixturePath = (name: string): string => {
  return resolve(repoRoot, 'tests/fixtures', name);
};

const commandName = (handler: CommandHandler): string => {
  return handler.name;
};
