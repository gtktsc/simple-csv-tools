/** Runnable API example shown by the local example runner. */
export type Example = {
  /** Human-readable example heading. */
  readonly title: string;
  /** Short explanation of demonstrated behavior. */
  readonly description: string;
  /** Produce example output synchronously or asynchronously. */
  readonly render: () => string | Promise<string>;
};

export type {
  CliCommand,
  CliSnapshotCoverage,
  CliSnapshotDataType,
  CliSnapshotExample,
  CliSnapshotInputKind,
  CliSnapshotResult,
  CliSnapshotRuntime,
  CliSnapshotRunOptions,
} from '@csv-types/cli/catalog';
