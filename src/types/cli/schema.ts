/** Policy applied when a logical input record fails validation. */
export type InvalidRecordMode = 'fail' | 'skip' | 'collect';

/** Exact schema and rejected-record options removed before legacy parsing. */
export type SchemaCommandOptions = {
  /** Remaining command arguments. */
  readonly argv: string[];
  /** Whether any schema-pipeline option was supplied. */
  readonly active: boolean;
  /** Input schema path. */
  readonly schema?: string;
  /** Whether unlisted logical columns are invalid. */
  readonly strictSchema: boolean;
  /** Whether unlisted logical columns are inferred. */
  readonly inferSchema: boolean;
  /** Invalid-record policy. */
  readonly onInvalid: InvalidRecordMode;
  /** Whether rejected records may still produce exit status zero. */
  readonly allowInvalid: boolean;
  /** JSONL rejects destination. */
  readonly rejects?: string;
};

/** Exact input-manifest options removed before legacy parsing. */
export type InputManifestCommandOptions = {
  /** Remaining command arguments. */
  readonly argv: string[];
  /** Whether any manifest option was supplied. */
  readonly active: boolean;
  /** Source manifest path. */
  readonly inputs?: string;
  /** Manifest column containing input paths. */
  readonly pathColumn?: string;
  /** Ordered manifest columns injected into every source record. */
  readonly metadata: readonly string[];
};
