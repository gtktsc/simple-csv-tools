import type { NaturalDateLocale } from '@helpers/natural-date-locales';
import { resolveNaturalDateLocale } from '@helpers/natural-date-locales';
import { collapseWhitespace, stripWhitespace } from '@helpers/whitespace';
import { applyAnchoredRelativeComposition } from '@services/inference/typed-natural-anchor';
import {
  applyRelativeSequence,
  localeCalendarPeriod,
  parseAbsoluteDateParts,
  relativeCalendarPeriod,
  utcDateParts,
} from '@services/inference/typed-natural-apply';
import {
  addDateDays,
  localeWeekday,
  relativeWeekday,
} from '@services/inference/typed-natural-calendar';
import { localeRelativeSequence } from '@services/inference/typed-natural-sequence';

import { formatDateParts } from './typed-date-utils.js';
import { parseStrptime } from './typed-strptime.js';

import type { DateParts } from './typed-date-utils.js';

/**
 * Parse date text using explicit strptime syntax or built-in ISO and natural rules.
 *
 * @param {string} value - Candidate date token.
 * @param {string | undefined} format - Optional strptime-compatible format.
 * @param {string | undefined} dateLocale - Locale for natural-language parsing.
 * @returns {string | undefined} Normalized ISO date, or undefined when unmatched.
 */
export const parseDateWithFormat = (
  value: string,
  format: string | undefined,
  dateLocale?: string,
): string | undefined => {
  const stripped = stripWhitespace(value);
  if (format === undefined && stripped.includes('\uFEFF')) {
    return undefined;
  }
  return format === undefined
    ? parseNaturalDate(collapseWhitespace(stripped), resolveNaturalDateLocale(dateLocale))
    : parseStrptime(stripped, format, false);
};

/**
 * Interpret natural-language date text while rejecting expressions with clock components.
 *
 * @param {string} value - Candidate natural expression.
 * @param {NaturalDateLocale} locale - Vocabulary and calendar rules.
 * @returns {string | undefined} Normalized ISO date, or undefined when unmatched.
 */
export const parseNaturalDate = (value: string, locale: NaturalDateLocale): string | undefined => {
  const composed = applyAnchoredRelativeComposition(value, TYPED_DATE_SOURCE, locale);
  if (composed !== undefined) {
    return composed.hasTime ? undefined : formatDateParts(utcDateParts(composed.value));
  }
  const parts = parseNaturalDateParts(value, TYPED_DATE_SOURCE, locale);
  return parts === undefined ? undefined : formatDateParts(parts);
};

/** Anchors `typed.Date` at `datetime.min`; `DateTime` uses the current local day. */
export const TYPED_DATE_SOURCE: DateParts = { year: 1, month: 1, day: 1 };

/**
 * Resolve absolute, named, weekday, and relative natural date components.
 *
 * @param {string} value - Candidate natural expression.
 * @param {DateParts} source - Anchor date for relative rules.
 * @param {NaturalDateLocale} locale - Vocabulary and date ordering.
 * @returns {DateParts | undefined} Valid calendar date, or undefined when unmatched.
 */
export const parseNaturalDateParts = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): DateParts | undefined => {
  const absolute = parseAbsoluteDateParts(value, locale);
  if (absolute !== undefined) {
    return absolute;
  }

  const normalized = value.trim().replace(/\s+/g, ' ');
  const lower = normalized.toLowerCase();
  const offset = locale.dayOffsets[lower];
  if (offset !== undefined) {
    return addDateDays(source, offset);
  }

  const weekday = localeWeekday(lower, locale);
  if (weekday) {
    return relativeWeekday(source, weekday.direction, weekday.index);
  }

  const calendarPeriod = localeCalendarPeriod(lower, locale);
  if (calendarPeriod) {
    return relativeCalendarPeriod(source, calendarPeriod.direction, calendarPeriod.unit);
  }

  const relativeSequence = localeRelativeSequence(lower, locale);
  if (relativeSequence) {
    const applied = applyRelativeSequence(source, relativeSequence);
    return applied.hasDate && !applied.hasTime ? utcDateParts(applied.value) : undefined;
  }
  return undefined;
};
