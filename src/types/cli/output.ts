import type { CliChunk } from '@csv-types/cli/streaming';

/** Exact global output options owned by the process runner. */
export type GlobalOutputOptions = {
  /** Arguments not owned by the global output parser. */
  readonly argv: string[];
  /** Requested destination, with dash denoting stdout. */
  readonly output?: string;
  /** Whether publication may replace an existing entry. */
  readonly force: boolean;
  /** Whether publication may create missing parent directories. */
  readonly mkdir: boolean;
};

/** Validated destination for one atomic file publication. */
export type AtomicOutputTarget = {
  /** Absolute destination path. */
  readonly path: string;
  /** Whether publication may replace an existing entry. */
  readonly force: boolean;
};

/** Temporary file ready for atomic publication. */
export type StagedAtomicOutput = AtomicOutputTarget & {
  /** Sibling temporary path containing complete synced output. */
  readonly temporaryPath: string;
};

/** Incremental writer for an atomically published side artifact. */
export type AtomicOutputWriter = {
  /** Append one output chunk. */
  readonly write: (chunk: CliChunk) => Promise<void>;
  /** Sync and close the temporary file. */
  readonly finish: () => Promise<StagedAtomicOutput>;
  /** Close and remove the temporary file. */
  readonly discard: () => Promise<void>;
};
