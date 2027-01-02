import type { CommonOptions, PositionalArgs } from '@csv-types/cli/invocation';
import type { StagedAtomicOutput } from '@csv-types/cli/output';

/** Mutable status recorded for one named SQL result. */
export type SqlResultPublicationEntry = {
  /** Current staging or publication state. */
  status: 'staged' | 'published' | 'publish_failed' | 'not_published';
  /** Publication failure detail. */
  error?: string;
};

/** Named SQL result prepared for ordered publication. */
export type StagedSqlResult = {
  /** Whether this result is emitted to stdout instead of a file. */
  readonly stdout: boolean;
  /** Complete temporary result file. */
  readonly staged: StagedAtomicOutput;
  /** Manifest entry updated during publication. */
  readonly entry: SqlResultPublicationEntry;
};

/** One table or view export requested by a SQL script workflow. */
export type NamedSqlResult = {
  /** SQLite table or view name. */
  readonly name: string;
  /** Output file path, or dash for stdout. */
  readonly path: string;
};

/** Exact SQL workflow options removed before legacy csvsql parsing. */
export type SqlWorkflowOptions = {
  /** Remaining csvsql arguments. */
  readonly argv: string[];
  /** Whether any workflow option was supplied. */
  readonly active: boolean;
  /** File containing legacy query text. */
  readonly queryFile?: string;
  /** Complete local SQLite script path. */
  readonly script?: string;
  /** Ordered named exports. */
  readonly results: readonly NamedSqlResult[];
  /** Required execution-manifest destination for script mode. */
  readonly executionManifest?: string;
};

/** Parsed legacy csvsql arguments shared by buffered and streaming paths. */
export type CsvsqlArgs = {
  /** Comma-separated table names. */
  tables?: string;
  /** Database connection string. */
  db?: string;
  /** Inline query text or query-file-compatible arguments. */
  query?: string | string[];
  /** Whether columns of whole numbers become integer columns. */
  integers?: boolean;
  /** Whether rows are inserted into a database. */
  insert?: boolean;
  /** Whether CREATE TABLE is omitted. */
  noCreate?: boolean;
  /** Whether generated CREATE TABLE uses IF NOT EXISTS. */
  createIfNotExists?: boolean;
  /** Whether existing destination tables are replaced. */
  overwrite?: boolean;
  /** SQL run before row inserts. */
  beforeInsert?: string;
  /** SQL run after row inserts. */
  afterInsert?: string;
  /** Separator used by legacy multi-query arguments. */
  sqlDelimiter: string;
  /** Extra tokens following INSERT. */
  prefix?: string[];
  /** Requested database insert chunk size. */
  chunkSize?: number;
  /** Whether generated column constraints are omitted. */
  noConstraints?: boolean;
  /** Comma-separated unique-constraint columns. */
  uniqueConstraint?: string;
  /** Optional database schema name. */
  dbSchema?: string;
  /** SQL compilation dialect. */
  dialect?: string;
  /** Minimum inferred text-column length. */
  minColLen: number;
  /** Inferred text-column length multiplier. */
  colLenMultiplier: number;
  /** Input delimiter sniff limit. */
  sniffLimit?: number;
  /** Whether legacy type inference is disabled. */
  noInference?: boolean;
  /** Raw repeated engine-option pairs. */
  engineOption?: unknown[];
} & CommonOptions &
  PositionalArgs;
