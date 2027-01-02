import type { AtomicOutputWriter, SchemaCommandOptions } from '@csv-types/cli';
import type { CsvTable } from '@csv-types/csv';
import type { TypedColumnType } from '@csv-types/inference';
import type { InputSchema, SchemaIssue } from '@csv-types/schema';

/** SQL column type resolved from CSV values. */
export type SqlColumnType = TypedColumnType | 'integer' | 'decimal';

/** In-memory table used by SQL query fallback. */
export type QueryTable = {
  /** SQL table name. */
  name: string;
  /** Parsed CSV table. */
  table: CsvTable;
  /** Resolved column types. */
  columnTypes: SqlColumnType[];
  /** Decimal scale by zero-based column index. */
  decimalScales: ReadonlyMap<number, number>;
  /** Columns whose cells stay exact text. */
  textColumns?: ReadonlySet<number>;
};

/** Record counters for schema-aware SQL imports. */
export type SchemaSqlCounters = {
  /** Input records read. */
  read: number;
  /** Valid records accepted. */
  accepted: number;
  /** Invalid records rejected. */
  rejected: number;
};

/** Manifest origin tracked for one imported row. */
export type SqlManifestRowOrigin = {
  /** Source path label. */
  readonly source: string;
  /** One-based source line. */
  readonly line: number;
  /** Manifest metadata. */
  readonly metadata: Readonly<Record<string, string>>;
  /** Schema issues found during preparation. */
  readonly issues: readonly SchemaIssue[];
};

/** Shared state for schema-aware SQL import execution. */
export type SchemaSqlState = {
  /** Schema workflow options. */
  readonly options: SchemaCommandOptions;
  /** Resolved input schema. */
  readonly schema?: InputSchema;
  /** Import counters. */
  readonly counters: SchemaSqlCounters;
  /** Reject-output writer, when configured. */
  readonly rejectWriter?: AtomicOutputWriter;
  /** Manifest metadata columns. */
  metadataHeaders: readonly string[];
  /** Source origin for each prepared row. */
  readonly rowOrigins: Map<readonly string[], SqlManifestRowOrigin>;
};
