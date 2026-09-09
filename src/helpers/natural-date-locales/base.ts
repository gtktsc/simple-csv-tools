export type { NaturalDateLocale, NaturalDateUnit } from '@helpers/natural-date-locales/types';

// Deterministic subset of natural date 2.6's built-in pdt_locales tables.
// Unsupported exact locale IDs fall back to en_US.

/** English month spellings accepted by natural-date parsing. */
export const ENGLISH_MONTHS = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sep'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
] as const;

/** English weekday spellings accepted by relative-date parsing. */
export const ENGLISH_WEEKDAYS = [
  ['monday', 'mon'],
  ['tuesday', 'tues', 'tue'],
  ['wednesday', 'wed'],
  ['thursday', 'thu'],
  ['friday', 'fri'],
  ['saturday', 'sat'],
  ['sunday', 'sun'],
] as const;

/** English quantity words; intentionally omits twelve to match natural date 2.6. */
export const ENGLISH_NUMBERS = {
  zero: 0,
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
} as const;

/** English duration-unit aliases grouped by canonical unit. */
export const ENGLISH_UNITS = {
  second: ['second', 'seconds', 'sec', 'secs', 's'],
  minute: ['minute', 'minutes', 'min', 'mins', 'm'],
  hour: ['hour', 'hours', 'hr', 'h'],
  day: ['day', 'days', 'dy', 'd'],
  week: ['week', 'weeks', 'wk', 'w'],
  month: ['month', 'months', 'mth'],
  year: ['year', 'years', 'yr', 'y'],
} as const;

/** English named times expressed as UTC hours. */
export const ENGLISH_NAMED_TIMES = {
  noon: 12,
  afternoon: 13,
  lunch: 12,
  morning: 6,
  breakfast: 8,
  dinner: 19,
  evening: 18,
  midnight: 0,
  night: 21,
  tonight: 21,
  eod: 17,
} as const;
