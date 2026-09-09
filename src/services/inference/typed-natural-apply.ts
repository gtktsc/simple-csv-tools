import type { NaturalDateLocale } from '@helpers/natural-date-locales';
import {
  AppliedRelativeSequence,
  isDateUnit,
  localeUnit,
  NaturalDateDateUnit,
  RelativeComponent,
  sortedRecordKeys,
} from '@services/inference/typed-natural-sequence';

import { addDateDays, naturalLanguageYear, utcDate, validDateParts } from './typed-date-utils.js';

import type { DateParts } from './typed-date-utils.js';

/**
 * Parse a locale modifier followed by a calendar unit.
 *
 * @param {string} value - Candidate phrase such as next month.
 * @param {NaturalDateLocale} locale - Modifier and unit aliases.
 * @returns {{ direction: -1 | 0 | 1; unit: NaturalDateDateUnit } | undefined} Direction and unit, or undefined when unmatched.
 */
export const localeCalendarPeriod = (
  value: string,
  locale: NaturalDateLocale,
): { direction: -1 | 0 | 1; unit: NaturalDateDateUnit } | undefined => {
  for (const modifier of sortedRecordKeys(locale.modifiers)) {
    if (!value.startsWith(`${modifier} `)) {
      continue;
    }
    const unit = localeUnit(value.slice(modifier.length).trim(), locale);
    const direction = locale.modifiers[modifier];
    if (direction !== undefined && unit !== undefined && isDateUnit(unit)) {
      return { direction, unit };
    }
  }
  return undefined;
};

/**
 * Apply ordered relative components to a UTC calendar anchor.
 *
 * @param {DateParts} source - Starting calendar date.
 * @param {readonly RelativeComponent[]} components - Quantities applied in source order.
 * @param {number} startHour - Initial UTC hour for time-bearing sequences.
 * @returns {AppliedRelativeSequence} Result plus date/time component metadata.
 */
export const applyRelativeSequence = (
  source: DateParts,
  components: readonly RelativeComponent[],
  startHour = 0,
): AppliedRelativeSequence => {
  let value = utcDate(source.year, source.month - 1, source.day);
  value.setUTCHours(startHour, 0, 0, 0);
  let hasDate = false;
  let hasTime = false;
  for (const component of components) {
    const next = applyRelativeComponent(value, component);
    if (next === undefined) {
      continue;
    }
    value = next;
    if (isDateUnit(component.unit)) {
      hasDate = true;
    } else {
      hasTime = true;
    }
  }
  return { value, hasDate, hasTime };
};

/**
 * Apply one calendar or clock component without mutating source Date.
 *
 * @param {Date} source - UTC date/time anchor.
 * @param {RelativeComponent} component - Signed quantity and canonical unit.
 * @returns {Date | undefined} Shifted copy, or undefined when result leaves supported years.
 */
export const applyRelativeComponent = (
  source: Date,
  component: RelativeComponent,
): Date | undefined => {
  if (component.unit === 'month' || component.unit === 'year') {
    return shiftRelativeDateTimeMonths(
      source,
      component.quantity * (component.unit === 'year' ? 12 : 1),
    );
  }
  const milliseconds =
    component.unit === 'week'
      ? 604_800_000
      : component.unit === 'day'
        ? 86_400_000
        : component.unit === 'hour'
          ? 3_600_000
          : component.unit === 'minute'
            ? 60_000
            : 1_000;
  const shifted = new Date(source.getTime() + component.quantity * milliseconds);
  return validRelativeDateTime(shifted) ? shifted : undefined;
};

/**
 * Shift a UTC date/time by whole and fractional months while preserving clock fields.
 *
 * @param {Date} source - UTC date/time copied before mutation.
 * @param {number} months - Signed month quantity; fractional part maps across target month days.
 * @returns {Date | undefined} Shifted value, or undefined outside supported years.
 */
export const shiftRelativeDateTimeMonths = (source: Date, months: number): Date | undefined => {
  const wholeMonths = Math.trunc(months);
  const shiftedParts = shiftWholeMonths(utcDateParts(source), wholeMonths);
  if (shiftedParts === undefined) {
    return undefined;
  }
  const shifted = utcDate(shiftedParts.year, shiftedParts.month - 1, shiftedParts.day);
  shifted.setUTCHours(
    source.getUTCHours(),
    source.getUTCMinutes(),
    source.getUTCSeconds(),
    source.getUTCMilliseconds(),
  );
  const fraction = months - wholeMonths;
  if (fraction !== 0) {
    shifted.setTime(
      shifted.getTime() +
        fraction * daysInMonth(shiftedParts.year, shiftedParts.month) * 86_400_000,
    );
  }
  return validRelativeDateTime(shifted) ? shifted : undefined;
};

/**
 * Test whether a Date is finite and lies within four-digit calendar years.
 *
 * @param {Date} value - Candidate UTC date/time.
 * @returns {boolean} Whether natural-date formatting supports it.
 */
export const validRelativeDateTime = (value: Date): boolean => {
  const year = value.getUTCFullYear();
  return Number.isFinite(value.getTime()) && year >= 1 && year <= 9999;
};

/**
 * Extract one-based UTC calendar components from a Date.
 *
 * @param {Date} value - Source date/time.
 * @returns {DateParts} UTC year, month, and day.
 */
export const utcDateParts = (value: Date): DateParts => {
  return {
    year: value.getUTCFullYear(),
    month: value.getUTCMonth() + 1,
    day: value.getUTCDate(),
  };
};

/**
 * Shift calendar components by whole months, clamping day to target month length.
 *
 * @param {DateParts} source - Starting calendar date.
 * @param {number} months - Signed whole-month offset.
 * @returns {DateParts | undefined} Shifted date, or undefined outside supported years.
 */
export const shiftWholeMonths = (source: DateParts, months: number): DateParts | undefined => {
  const absoluteMonth = source.year * 12 + source.month - 1 + months;
  const year = Math.floor(absoluteMonth / 12);
  const month = (((absoluteMonth % 12) + 12) % 12) + 1;
  if (year < 1 || year > 9999) {
    return undefined;
  }
  return { year, month, day: Math.min(source.day, daysInMonth(year, month)) };
};

/**
 * Return Gregorian month length including century leap-year rules.
 *
 * @param {number} year - Full calendar year.
 * @param {number} month - One-based month.
 * @returns {number} Number of days in month.
 */
export const daysInMonth = (year: number, month: number): number => {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
};

/**
 * Resolve previous/current/next calendar day, week, month, or year boundaries.
 *
 * @param {DateParts} source - Anchor date.
 * @param {-1 | 0 | 1} direction - Previous, current, or next period.
 * @param {NaturalDateDateUnit} unit - Selects day, week, month, or year boundary arithmetic.
 * @returns {DateParts | undefined} Resolved date, or undefined for unsupported current-day rule.
 */
export const relativeCalendarPeriod = (
  source: DateParts,
  direction: -1 | 0 | 1,
  unit: NaturalDateDateUnit,
): DateParts | undefined => {
  if (unit === 'day') {
    return direction === 0 ? undefined : addDateDays(source, direction);
  }
  if (unit === 'week') {
    if (direction !== 0) {
      return addDateDays(source, direction * 7);
    }
    const weekday = (utcDate(source.year, source.month - 1, source.day).getUTCDay() + 6) % 7;
    return addDateDays(source, 4 - weekday);
  }
  if (unit === 'month') {
    return direction === 0
      ? { ...source, day: daysInMonth(source.year, source.month) }
      : shiftWholeMonths({ ...source, day: 1 }, direction);
  }
  const year = source.year + direction;
  if (year < 1 || year > 9999) {
    return undefined;
  }
  return direction === 0 ? { year, month: 12, day: 31 } : { year, month: 1, day: 1 };
};

/**
 * Validate named month date captures and normalize two-digit years.
 *
 * @param {string | undefined} yearText - Captured year.
 * @param {string | undefined} monthText - Locale month alias.
 * @param {string | undefined} dayText - Captured day of month.
 * @param {NaturalDateLocale} locale - Month vocabulary.
 * @returns {DateParts | undefined} Valid calendar components, or undefined when invalid.
 */
export const validatedNamedDate = (
  yearText: string | undefined,
  monthText: string | undefined,
  dayText: string | undefined,
  locale: NaturalDateLocale,
): DateParts | undefined => {
  const year = Number(yearText);
  const month = localeMonthNumber(monthText ?? '', locale);
  const day = Number(dayText);
  return month !== undefined && validDateParts(year, month, day) ? { year, month, day } : undefined;
};

/**
 * Resolve a locale month alias to its one-based calendar number.
 *
 * @param {string} value - Full or abbreviated month text.
 * @param {NaturalDateLocale} locale - Ordered month aliases.
 * @returns {number | undefined} One-based month, or undefined when unmatched.
 */
export const localeMonthNumber = (value: string, locale: NaturalDateLocale): number | undefined => {
  const normalized = value.replace(/\.$/, '').toLowerCase();
  const index = locale.months.findIndex((aliases) => aliases.includes(normalized));
  return index < 0 ? undefined : index + 1;
};

/**
 * Parse ISO, locale numeric, and locale named absolute dates.
 *
 * @param {string} value - Candidate absolute date text.
 * @param {NaturalDateLocale} locale - Numeric order and month aliases.
 * @returns {DateParts | undefined} Valid calendar components, or undefined when invalid.
 */
export const parseAbsoluteDateParts = (
  value: string,
  locale: NaturalDateLocale,
): DateParts | undefined => {
  const normalized = value.trim().replace(/\s+/g, ' ');
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalized);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    return validDateParts(year, month, day) ? { year, month, day } : undefined;
  }

  const numeric = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(normalized);
  if (numeric) {
    const first = Number(numeric[1]);
    const second = Number(numeric[3]);
    const month = locale.dateOrder === 'mdy' ? first : second;
    const day = locale.dateOrder === 'mdy' ? second : first;
    const year = naturalLanguageYear(Number(numeric[4]));
    return validDateParts(year, month, day) ? { year, month, day } : undefined;
  }

  const monthFirst = /^(.+?)\s+(\d{1,2})(?:st|nd|rd|th|\.)?(?:,\s*|\s+)(\d{4})$/iu.exec(normalized);
  if (monthFirst) {
    return validatedNamedDate(monthFirst[3], monthFirst[1], monthFirst[2], locale);
  }

  const dayFirst = /^(\d{1,2})(?:st|nd|rd|th|\.)?\s+(.+?)\s+(\d{4})$/iu.exec(normalized);
  if (dayFirst) {
    return validatedNamedDate(dayFirst[3], dayFirst[2], dayFirst[1], locale);
  }
  return undefined;
};
