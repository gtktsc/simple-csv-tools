import type { NaturalDateUnit } from '@helpers/natural-date-locales';

/** Calendar date components using one-based month and day values. */
export type DateParts = {
  /** Four-digit calendar year. */
  year: number;
  /** One-based calendar month. */
  month: number;
  /** One-based day of month. */
  day: number;
};

/** Parsed duration seconds retaining integer precision when possible. */
export type ParsedTimeDeltaSeconds =
  /** Exact whole-second duration. */
  | {
      /** Selects exact bigint arithmetic. */
      kind: 'integer';
      /** Signed whole-second count. */
      value: bigint;
    }
  /** Fractional duration represented as a JavaScript number. */
  | {
      /** Selects fractional number arithmetic. */
      kind: 'float';
      /** Signed seconds including fractional precision. */
      value: number;
    };

/** One optional duration token and its conversion factor to seconds. */
export type TimeDeltaPart = {
  /** Source quantity, or undefined when unit was omitted. */
  amount: string | undefined;
  /** Number of seconds represented by one unit. */
  multiplier: number;
};

/** Strategy used to anchor a relative natural-language date expression. */
export type RelativeDateAnchorKind =
  | 'absolute'
  | 'day-offset'
  | 'weekday'
  | 'calendar'
  | 'boundary';

/** Concrete date from which relative components are applied. */
export type RelativeDateAnchor = {
  /** Rule that produced the anchor. */
  kind: RelativeDateAnchorKind;
  /** Resolved anchor date. */
  parts: DateParts;
};

/** Parsed anchored expression plus ordering required for calendar semantics. */
export type RelativeDateComposition = {
  /** Resolved absolute or relative anchor. */
  anchor: RelativeDateAnchor;
  /** Ordered quantities applied around the anchor. */
  components: RelativeComponent[];
  /** Whether components occur before anchor text and must be applied first. */
  sequenceFirst: boolean;
};

/** Calendar-only subset of natural-date units. */
export type NaturalDateDateUnit = Extract<NaturalDateUnit, 'day' | 'week' | 'month' | 'year'>;

/** Signed quantity paired with its canonical natural-date unit. */
export type RelativeComponent = {
  /** Signed quantity after prefix and suffix direction handling. */
  quantity: number;
  /** Canonical unit to add to the anchor. */
  unit: NaturalDateUnit;
};

/** Result of applying a relative sequence with date/time presence metadata. */
export type AppliedRelativeSequence = {
  /** Resulting UTC date and time. */
  value: Date;
  /** Whether input specified a calendar component. */
  hasDate: boolean;
  /** Whether input specified a clock component. */
  hasTime: boolean;
};

/** Locale-normalized numeric text plus leading-zero policy state. */
export type NormalizedTypedNumber = {
  /** ASCII decimal text after symbol and locale normalization. */
  normalized: string;
  /** Whether a multi-digit integer retained a forbidden leading zero. */
  hasDisallowedLeadingZeroes: boolean;
};

/** Finite decimal decomposed for exact precision and exponent checks. */
export type DecimalContextValue = {
  /** Canonical sign, excluding positive plus signs. */
  sign: '' | '-';
  /** Significant decimal digits without a point. */
  digits: string;
  /** Base-10 exponent applied to digits. */
  exponent: bigint;
};

/** Compiled strptime capture metadata for one directive. */
export type StrptimePart = {
  /** Named regular-expression capture used to recover the parsed component. */
  key: string;
};
