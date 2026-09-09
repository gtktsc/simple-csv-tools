/** Canonical duration units understood by natural-language parsing. */
export type NaturalDateUnit = 'second' | 'minute' | 'hour' | 'day' | 'week' | 'month' | 'year';

/** Immutable locale tables used by deterministic natural-date inference. */
export type NaturalDateLocale = {
  /** Exact locale identifier accepted by CLI inference options. */
  readonly id: string;
  /** Order used for ambiguous numeric month and day components. */
  readonly dateOrder: 'mdy' | 'dmy';
  /** Locale decimal separator used inside time and quantity tokens. */
  readonly decimalMark: '.' | ',';
  /** Separators accepted between clock components. */
  readonly timeSeparators: readonly string[];
  /** Month aliases ordered from January through December. */
  readonly months: readonly (readonly string[])[];
  /** Weekday aliases ordered from Monday through Sunday. */
  readonly weekdays: readonly (readonly string[])[];
  /** Named days mapped to offsets from the anchor date. */
  readonly dayOffsets: Readonly<Record<string, number>>;
  /** Quantity words mapped to numeric values. */
  readonly numbers: Readonly<Record<string, number>>;
  /** Accepted spellings grouped by canonical duration unit. */
  readonly units: Readonly<Partial<Record<NaturalDateUnit, readonly string[]>>>;
  /** Relative modifiers mapped to previous, current, or next direction. */
  readonly modifiers: Readonly<Record<string, -1 | 0 | 1>>;
  /** Leading relative phrases mapped to arithmetic direction. */
  readonly relativePrefixes: Readonly<Record<string, number>>;
  /** Trailing relative phrases mapped to arithmetic direction. */
  readonly relativeSuffixes: Readonly<Record<string, -1 | 0 | 1>>;
  /** Named start or end boundaries for calendar periods. */
  readonly relativeBoundaries?: Readonly<Record<string, 'month' | 'year'>>;
  /** Named times mapped to hours after midnight. */
  readonly namedTimes: Readonly<Record<string, number>>;
  /** Locale meridian markers mapped to their hour offsets. */
  readonly meridians: Readonly<Record<string, 0 | 12>>;
  /** Words ignored while interpreting natural expressions. */
  readonly fillers: readonly string[];
};
