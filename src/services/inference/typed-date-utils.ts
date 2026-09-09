import type { DateParts } from '@services/inference/types';

export type { DateParts } from '@services/inference/types';

/** Lowercase English month names in calendar order. */
export const ENGLISH_MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
] as const;

/**
 * Resolve full or three-letter English month text to a one-based month.
 *
 * @param {string} value - Month name, optionally ending with a period.
 * @returns {number | undefined} One-based month, or undefined when unmatched.
 */
export const englishMonthNumber = (value: string): number | undefined => {
  const normalized = value.replace(/\.$/, '').toLowerCase();
  const index = ENGLISH_MONTHS.findIndex(
    (month) => normalized === month || (normalized.length === 3 && month.startsWith(normalized)),
  );
  return index < 0 ? undefined : index + 1;
};

/**
 * Format validated calendar components as zero-padded ISO date text.
 *
 * @param {DateParts} parts - Calendar year, month, and day.
 * @returns {string} YYYY-MM-DD text.
 */
export const formatDateParts = (parts: DateParts): string => {
  return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
};

/**
 * Expand two-digit natural-language years into the 1950-2049 window.
 *
 * @param {number} year - Parsed year component.
 * @returns {number} Four-digit year when input is below 100.
 */
export const naturalLanguageYear = (year: number): number => {
  if (year >= 100) {
    return year;
  }
  return year < 50 ? 2000 + year : 1900 + year;
};

/**
 * Normalize fractional seconds to exactly six microsecond digits.
 *
 * @param {string | undefined} value - Digits following a decimal point.
 * @returns {string} Empty text or a dot-prefixed six-digit fraction.
 */
export const normalizedFraction = (value: string | undefined): string => {
  return value === undefined ? '' : `.${value.slice(0, 6).padEnd(6, '0')}`;
};

/**
 * Assemble normalized date, clock, fractional, and timezone components.
 *
 * @param {string} date - ISO date prefix.
 * @param {number} hour - Hour from 0 through 23.
 * @param {number} minute - Minute from 0 through 59.
 * @param {number} second - Second from 0 through 59.
 * @param {string} fraction - Optional normalized fractional suffix.
 * @param {string} timezone - Optional normalized timezone suffix.
 * @returns {string} Space-separated datetime text.
 */
export const formatDateTimeText = (
  date: string,
  hour: number,
  minute: number,
  second: number,
  fraction = '',
  timezone = '',
): string => {
  return `${date} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}${fraction}${timezone}`;
};

/**
 * Validate real Gregorian date components within supported four-digit years.
 *
 * @param {number} year - Calendar year from 1 through 9999.
 * @param {number} month - One-based month.
 * @param {number} day - One-based day of month.
 * @returns {boolean} Whether components identify an existing date.
 */
export const validDateParts = (year: number, month: number, day: number): boolean => {
  if (
    !Number.isInteger(year) ||
    year < 1 ||
    year > 9999 ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return false;
  }
  const date = utcDate(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
};

/**
 * Construct midnight UTC without JavaScript's special handling for years below 100.
 *
 * @param {number} year - Full calendar year.
 * @param {number} monthIndex - Zero-based month.
 * @param {number} day - One-based day of month.
 * @returns {Date} Mutable UTC Date holding requested components.
 */
export const utcDate = (year: number, monthIndex: number, day: number): Date => {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return date;
};

/**
 * Validate minute and second clock components.
 *
 * @param {number} minute - Candidate minute.
 * @param {number} second - Candidate second.
 * @returns {boolean} Whether both are integers from 0 through 59.
 */
export const validTimeParts = (minute: number, second: number): boolean => {
  return (
    Number.isInteger(minute) &&
    minute >= 0 &&
    minute <= 59 &&
    Number.isInteger(second) &&
    second >= 0 &&
    second <= 59
  );
};

/**
 * Normalize Z and compact numeric timezone offsets to signed HH:MM text.
 *
 * @param {string | undefined} value - Candidate timezone suffix.
 * @returns {string | undefined} Normalized offset, or undefined when invalid.
 */
export const normalizeTimezone = (value: string | undefined): string | undefined => {
  if (!value) {
    return undefined;
  }
  if (value.toUpperCase() === 'Z') {
    return '+00:00';
  }
  const match = /^([+-])(\d{2}):?(\d{2})$/.exec(value);
  if (!match) {
    return undefined;
  }
  const hour = Number(match[2]);
  const minute = Number(match[3]);
  if (hour > 23 || minute > 59) {
    return undefined;
  }
  if (hour === 0 && minute === 0) {
    return '+00:00';
  }
  return `${match[1]}${match[2]}:${match[3]}`;
};

/**
 * Escape regular-expression syntax so locale text can be embedded literally.
 *
 * @param {string} value - Literal source text.
 * @returns {string} Regular-expression-safe text.
 */
export const escapeRegex = (value: string): string => {
  return value.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');
};

/**
 * Add calendar days in UTC while enforcing supported four-digit years.
 *
 * @param {DateParts} source - Anchor date.
 * @param {number} offset - Signed day count.
 * @returns {DateParts | undefined} Shifted date, or undefined outside supported years.
 */
export const addDateDays = (source: DateParts, offset: number): DateParts | undefined => {
  const date = utcDate(source.year, source.month - 1, source.day);
  date.setUTCDate(date.getUTCDate() + offset);
  const parts = {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  };
  return validDateParts(parts.year, parts.month, parts.day) ? parts : undefined;
};
