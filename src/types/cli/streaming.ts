import type { CliContext } from '@csv-types/cli/context';

/** Text or bytes emitted by a streaming command. */
export type CliChunk = string | Uint8Array;

/** Lazily produced command result. */
export type CliStreamResult = {
  /** Immediate or deferred process-compatible exit status. */
  exitCode: number | Promise<number>;
  /** Lazily emitted standard-output chunks. */
  stdout: AsyncIterable<CliChunk>;
  /** Lazily emitted standard-error chunks. */
  stderr: AsyncIterable<CliChunk>;
};

/** Handler used by commands that expose output streams. */
export type StreamingCommandHandler = (
  argv: string[],
  context: CliContext,
) => Promise<CliStreamResult> | CliStreamResult;
