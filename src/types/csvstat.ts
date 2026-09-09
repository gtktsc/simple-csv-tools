import type { CommonOptions, PositionalArgs } from '@csv-types/cli';

/** Parsed arguments for the CSV statistics command. */
export type CsvstatArgs = {
  /** Print column names. */
  names?: boolean;
  /** Selected columns. */
  columns?: string;
  /** Print row count. */
  count?: boolean;
  /** Emit JSON. */
  json?: boolean;
  /** JSON indentation width. */
  indent?: number;
  /** Emit CSV. */
  csv?: boolean;
  /** Include inferred types. */
  type?: boolean;
  /** Include means. */
  mean?: boolean;
  /** Include sums. */
  sum?: boolean;
  /** Include medians. */
  median?: boolean;
  /** Include minima. */
  min?: boolean;
  /** Include maxima. */
  max?: boolean;
  /** Include unique counts. */
  unique?: boolean;
  /** Include null presence. */
  nulls?: boolean;
  /** Include non-null counts. */
  nonNulls?: boolean;
  /** Include standard deviations. */
  stdev?: boolean;
  /** Include maximum text lengths. */
  len?: boolean;
  /** Include maximum decimal precision. */
  maxPrecision?: boolean;
  /** Include frequencies. */
  freq?: boolean;
  /** Maximum frequency rows. */
  freqCount?: number;
  /** Decimal display format. */
  decimalFormat?: string;
  /** Delimiter sniff limit. */
  sniffLimit?: number;
  /** Whether inference is disabled. */
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

/** Exact timedelta statistic. */
export type TimeDeltaStatValue = {
  /** Signed duration in microseconds. */
  microseconds: bigint;
};

/** Exact JSON value used by statistics output. */
export type JsonValue =
  | boolean
  | number
  | string
  | RawJson
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Exact pre-serialized JSON token. */
export type RawJson = {
  /** JSON token text. */
  __rawJson: string;
};

/** Cell used by CSV statistics output. */
export type StatCell = string | undefined;

/** Collected statistics for one CSV column. */
export type ColumnStat = {
  /** Zero-based column index. */
  columnId: number;
  /** Source column name. */
  columnName: string;
  /** Inferred display type. */
  type: 'Boolean' | 'Number' | 'TimeDelta' | 'Date' | 'DateTime' | 'Text';
  /** Whether any null values exist. */
  nulls: boolean;
  /** Non-null value count. */
  nonnulls: number;
  /** Unique value count. */
  unique: number;
  /** Maximum text length. */
  len?: number;
  /** Minimum value. */
  min?: number | string | TimeDeltaStatValue;
  /** Maximum value. */
  max?: number | string | TimeDeltaStatValue;
  /** Sum. */
  sum?: number | TimeDeltaStatValue;
  /** Arithmetic mean. */
  mean?: number | TimeDeltaStatValue;
  /** Median. */
  median?: number;
  /** Population standard deviation. */
  stdev?: number;
  /** Maximum decimal precision. */
  maxprecision?: number;
  /** Ordered value frequencies. */
  freq: Array<{
    /** Display value. */
    value: string;
    /** JSON output value. */
    jsonValue: JsonValue;
    /** Occurrence count. */
    count: number;
  }>;
};
