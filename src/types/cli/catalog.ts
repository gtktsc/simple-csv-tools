/** Executable names exposed by this package. */
export type CliCommand =
  | 'simple-csv-clean'
  | 'simple-csv-cut'
  | 'simple-csv-dedupe'
  | 'simple-csv-diff'
  | 'simple-csv-format'
  | 'simple-csv-grep'
  | 'simple-csv-join'
  | 'simple-csv-json'
  | 'simple-csv-js'
  | 'simple-csv-look'
  | 'simple-csv-sort'
  | 'simple-csv-sql'
  | 'simple-csv-stack'
  | 'simple-csv-stat'
  | 'simple-csv-in2csv'
  | 'simple-csv-sql2csv';

/** Logical value categories exercised by a CLI snapshot example. */
export type CliSnapshotDataType =
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'decimal'
  | 'empty'
  | 'integer'
  | 'multiline'
  | 'null'
  | 'text'
  | 'unicode';

/** Input channels exercised by a CLI snapshot example. */
export type CliSnapshotInputKind = 'file' | 'interactive' | 'query' | 'stdin';

/** Machine-readable coverage metadata for expanded snapshot cases. */
export type CliSnapshotCoverage = {
  /** Stable dataset or scenario identifier. */
  readonly dataset: string;
  /** Input channels used by this invocation. */
  readonly inputKinds: readonly CliSnapshotInputKind[];
  /** Value categories materially represented by this invocation. */
  readonly dataTypes: readonly CliSnapshotDataType[];
};

/** One executable CLI usage example and its snapshot metadata. */
export type CliSnapshotExample = {
  /** Executable invoked by the example. */
  readonly command: CliCommand;
  /** Human-readable scenario name. */
  readonly title: string;
  /** Command-line arguments passed after the executable name. */
  readonly args: readonly string[];
  /** Optional standard-input text supplied to the command. */
  readonly stdin?: string;
  /** Expected child-process exit status; successful execution is the default. */
  readonly expectedExitCode?: number;
  /** Optional structured coverage metadata for catalog completeness checks. */
  readonly coverage?: CliSnapshotCoverage;
};

/** Captured process result stored in a CLI snapshot. */
export type CliSnapshotResult = {
  /** Child-process exit status, or null when unavailable. */
  readonly code: number | null;
  /** Captured standard output. */
  readonly stdout: string;
  /** Captured standard error. */
  readonly stderr: string;
};

/** Runtime selected when executing one CLI snapshot example. */
export type CliSnapshotRuntime = 'source' | 'compiled';

/** Filesystem and runtime controls for CLI snapshot execution. */
export type CliSnapshotRunOptions = {
  /** Package root containing source and compiled entry points. */
  readonly projectRootPath?: string;
  /** Source or compiled command implementation to execute. */
  readonly runtime?: CliSnapshotRuntime;
};
