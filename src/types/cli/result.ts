import type { CliContext } from '@csv-types/cli/context';

/** Fully buffered command result. */
export type CliResult = {
  /** Process-compatible exit status. */
  exitCode: number;
  /** Complete standard-output text. */
  stdout: string;
  /** Complete standard-error text. */
  stderr: string;
};

/** Handler used by commands that return buffered output. */
export type CommandHandler = (
  argv: string[],
  context: CliContext,
) => Promise<CliResult> | CliResult;
