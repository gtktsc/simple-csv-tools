import type {
  AtomicOutputTarget,
  AtomicOutputWriter,
  CsvsqlArgs,
  NamedSqlResult,
  StagedAtomicOutput,
} from '@csv-types/cli';
import type { CsvStreamRecord } from '@csv-types/csv';
import type { InputSchema } from '@csv-types/schema';

/** Record counters for a SQL workflow. */
export type WorkflowCounters = {
  /** Input rows read. */
  read: number;
  /** Valid rows imported. */
  accepted: number;
  /** Invalid rows rejected. */
  rejected: number;
};

/** Terminal SQL workflow status. */
export type WorkflowStatus = 'complete' | 'completed_with_rejects' | 'publish_failed' | 'failed';

/** Publication status for one result target. */
export type ResultStatus = 'staged' | 'published' | 'publish_failed' | 'not_published';

/** Execution manifest entry for one result. */
export type ExecutionResultEntry = {
  /** Result name. */
  readonly name: string;
  /** Published path. */
  readonly path: string;
  /** Serialized byte count. */
  bytes: number;
  /** SHA-256 digest. */
  sha256: string;
  /** Publication status. */
  status: ResultStatus;
  /** Publication error. */
  error?: string;
};

/** Deferred workflow completion. */
export type WorkflowCompletion = {
  /** Process exit status. */
  readonly exitCode: number;
  /** Import counters. */
  readonly counters: WorkflowCounters;
  /** Deferred error output. */
  readonly error?: string;
  /** Manifest text emitted when publication fails. */
  readonly manifestFallback?: string;
  /** Whether stderr includes record totals. */
  readonly reportRecords?: boolean;
};

/** Manifest source selected for a workflow. */
export type WorkflowSource = {
  /** Source path. */
  readonly path: string;
  /** Source label. */
  readonly source: string;
  /** Source metadata. */
  readonly metadata: Readonly<Record<string, string>>;
  /** Encoding of materialized text instead of the original input bytes. */
  readonly encoding?: string;
};

/** Open source stream used by a SQL workflow. */
export type OpenWorkflowInput = WorkflowSource & {
  /** Resolved input headers. */
  readonly headers: string[];
  /** First row consumed during preparation. */
  readonly firstData?: CsvStreamRecord;
  /** Remaining records. */
  readonly iterator: AsyncIterator<CsvStreamRecord>;
};

/** Prepared configuration shared by import and query workflows. */
export type ImportConfiguration = {
  /** Parsed CSV SQL arguments. */
  readonly args: CsvsqlArgs;
  /** Resolved input schema. */
  readonly schema?: InputSchema;
  /** Manifest metadata columns. */
  readonly metadataHeaders: readonly string[];
  /** Ordered workflow sources. */
  readonly sources: readonly WorkflowSource[];
  /** Destination table name. */
  readonly tableName: string;
  /** Reject-output writer. */
  readonly rejectWriter?: AtomicOutputWriter;
};

/** Prepared script workflow configuration. */
export type WorkflowConfiguration = ImportConfiguration & {
  /** SQL script text. */
  readonly script: string;
  /** Named output targets. */
  readonly resultTargets: readonly PreparedResultTarget[];
  /** Execution-manifest target. */
  readonly executionManifestTarget: AtomicOutputTarget;
};

/** Prepared query workflow configuration. */
export type QueryConfiguration = ImportConfiguration & {
  /** Ordered SQL queries. */
  readonly queries: readonly string[];
};

/** Named SQL result with its publication target. */
export type PreparedResultTarget = NamedSqlResult & {
  /** Atomic publication target. */
  readonly target: AtomicOutputTarget;
  /** Whether result is also emitted to stdout. */
  readonly stdout: boolean;
};

/** Result staged for atomic publication. */
export type StagedResult = PreparedResultTarget & {
  /** Staged temporary output. */
  readonly staged: StagedAtomicOutput;
  /** Mutable execution-manifest entry. */
  readonly entry: ExecutionResultEntry;
};

/** Value accepted by SQLite workflow bindings. */
export type SqliteBindValue = string | number | bigint | null;

/** SQLite statement surface used by workflows. */
export type SqliteStatementCompat = {
  /** Execute and collect all rows. */
  all(): unknown[];
  /** Return result column metadata. */
  columns?: () => unknown[];
  /** Iterate result rows. */
  iterate?: () => Iterable<unknown>;
  /** Execute a mutation. */
  run(...values: SqliteBindValue[]): unknown;
  /** Enable bigint reads. */
  setReadBigInts?: (enabled: boolean) => void;
  /** Enable array row output. */
  setReturnArrays?: (enabled: boolean) => void;
};

/** SQLite database surface used by workflows. */
export type SqliteDatabaseCompat = {
  /** Close database resources. */
  close(): void;
  /** Execute SQL text. */
  exec(sql: string): void;
  /** Prepare one SQL statement. */
  prepare(sql: string): SqliteStatementCompat;
  /** Register aggregate function. */
  aggregate(
    name: string,
    options: {
      /** Initial accumulator. */
      start: string | null;
      /** Whether arguments use bigint values. */
      useBigIntArguments: boolean;
      /** Aggregate step callback. */
      step: (accumulator: string | null, value: string | bigint | number | null) => string | null;
    },
  ): void;
  /** Register scalar function. */
  function(
    name: string,
    options: {
      /** Whether function is deterministic. */
      deterministic: boolean;
      /** Whether arguments use bigint values. */
      useBigIntArguments: boolean;
    },
    callback: (value: string | bigint | number, scale: bigint) => string,
  ): void;
};
