/** Exact parsed decimal representation. */
export type ParsedDecimal = {
  /** Signed integer coefficient. */
  readonly coefficient: bigint;
  /** Number of fractional decimal places. */
  readonly scale: number;
  /** Canonical decimal text. */
  readonly canonical: string;
};

/** Column kinds accepted by an explicit input schema. */
export type InputSchemaType =
  | 'text'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'decimal';

/** Validated definition for one logical input column. */
export type InputSchemaColumn = {
  /** Conversion applied to the column. */
  readonly type: InputSchemaType;
  /** Whether every source logical header must provide the column. */
  readonly required: boolean;
  /** Date or datetime token format. */
  readonly format?: string;
  /** Fixed decimal scale. */
  readonly scale?: number;
};

/** Ordered mapping from logical column name to definition. */
export type InputSchema = ReadonlyMap<string, InputSchemaColumn>;

/** Materialized logical schema after metadata, source headers, and inference. */
export type ResolvedInputSchema = {
  /** Logical output column order. */
  readonly headers: readonly string[];
  /** Definitions aligned with headers. */
  readonly columns: readonly InputSchemaColumn[];
};

/** One column-level record validation problem. */
export type SchemaIssue = {
  /** Logical column name. */
  readonly column: string;
  /** Original invalid text. */
  readonly value: string;
  /** Stable machine-readable issue code. */
  readonly code: string;
  /** Human-readable validation detail. */
  readonly message: string;
};

/** Normalized record plus every validation issue. */
export type SchemaRecordResult = {
  /** Values aligned with the resolved schema. */
  readonly values: string[];
  /** All issues found in this logical record. */
  readonly issues: SchemaIssue[];
};
