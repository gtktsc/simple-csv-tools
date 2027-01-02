import type { NullOptions } from '@helpers/nulls';

/** Scalar value produced by typed JSON inference. */
export type JsonScalar = boolean | number | string | null;

/** Options controlling scalar JSON inference. */
export type InferenceOptions = {
  /** Whether every input remains text. */
  noInference?: boolean;
  /** Locale used for numeric parsing. */
  locale?: string;
  /** Whether numeric values may omit a leading zero. */
  noLeadingZeroes?: boolean;
} & NullOptions;

/** Value category inferred for one CSV column. */
export type TypedColumnType = 'boolean' | 'number' | 'timedelta' | 'date' | 'datetime' | 'text';

/** Options controlling CSV value inference and formatting. */
export type TypedOptions = {
  /** Locale used for numeric parsing. */
  locale?: string;
  /** Locale used for natural-language date parsing. */
  dateLocale?: string;
  /** Explicit date input format. */
  dateFormat?: string;
  /** Explicit datetime input format. */
  datetimeFormat?: string;
  /** Whether numeric values may omit a leading zero. */
  noLeadingZeroes?: boolean;
  /** Separator between date and time components. */
  datetimeSeparator?: ' ' | 'T';
  /** Zero-based indexes of columns whose cells stay exact text. */
  textColumns?: ReadonlySet<number>;
  /** Read a column of only `0` and `1` as numbers, not booleans. */
  integers?: boolean;
} & NullOptions;
