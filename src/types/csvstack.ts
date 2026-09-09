import type { CommonOptions, PositionalArgs } from '@csv-types/cli';
import type { CsvStreamRecord } from '@csv-types/csv';

/** Parsed arguments for the CSV stack command. */
export type CsvstackArgs = {
  /** Comma-separated group values. */
  groups?: string;
  /** Added group column name. */
  groupName?: string;
  /** Whether source filenames become group values. */
  filenames?: boolean;
} & CommonOptions &
  PositionalArgs;

/** Shared schema-workflow options parsed before legacy arguments. */
export type StackSchemaCommonOptions = {
  /** Remaining arguments for legacy parsing. */
  readonly argv: string[];
  /** Inference locale. */
  readonly locale?: string;
  /** Whether blanks remain strings. */
  readonly blanks?: boolean;
  /** Values interpreted as null. */
  readonly nullValue?: string[];
};

/** Completion state for schema-aware stacking. */
export type SchemaStackCompletion = {
  /** Process exit status. */
  readonly exitCode: number;
  /** Record counters. */
  readonly counters: RecordCounters;
  /** Deferred error output. */
  readonly error?: string;
};

/** Record counters for schema validation. */
export type RecordCounters = {
  /** Input records read. */
  read: number;
  /** Records written to primary output. */
  accepted: number;
  /** Records written to reject output. */
  rejected: number;
};

/** Open input tracked by schema-aware stacking. */
export type SchemaStackInput = {
  /** Input path, or undefined for standard input. */
  readonly path: string | undefined;
  /** Manifest metadata associated with the input. */
  readonly metadata: Readonly<Record<string, string>>;
  /** Resolved source headers. */
  readonly headers: string[];
  /** First data record consumed during preparation. */
  readonly firstData?: CsvStreamRecord;
  /** Remaining source records. */
  readonly iterator: AsyncIterator<CsvStreamRecord>;
};
