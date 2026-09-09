import type { NaturalDateLocale } from '@helpers/natural-date-locales';
import { resolveNaturalDateLocale } from '@helpers/natural-date-locales';
import { collapseWhitespace, stripWhitespace } from '@helpers/whitespace';

import {
  escapeRegex,
  formatDateParts,
  formatDateTimeText,
  normalizedFraction,
  normalizeTimezone,
  utcDate,
  validDateParts,
  validTimeParts,
} from './typed-date-utils.js';
import {
  applyAnchoredRelativeComposition,
  applyDateComponents,
  applyRelativeSequence,
  isDateUnit,
  localeCalendarPeriod,
  localePlainRelativeSequence,
  localeRelativeSequence,
  parseNaturalDateParts,
  sortedRecordKeys,
  utcDateParts,
} from './typed-natural-date.js';
import { parseStrptime } from './typed-strptime.js';

import type { DateParts } from './typed-date-utils.js';
import type { AppliedRelativeSequence } from './typed-natural-date.js';

/**
 * Parse datetime text using an explicit strptime format or built-in ISO and natural rules.
 *
 * @param {string} value - Candidate datetime token.
 * @param {string | undefined} format - Optional strptime-compatible format.
 * @param {string | undefined} dateLocale - Locale for natural-language parsing.
 * @returns {string | undefined} Normalized datetime text, or undefined when unmatched.
 */
export const parseDateTimeWithFormat = (
  value: string,
  format: string | undefined,
  dateLocale?: string,
): string | undefined => {
  const stripped = stripWhitespace(value);
  if (format === undefined && stripped.includes('\uFEFF')) {
    return undefined;
  }
  return format === undefined
    ? parseNaturalDateTime(collapseWhitespace(stripped), resolveNaturalDateLocale(dateLocale))
    : parseStrptime(stripped, format, true);
};

/**
 * Interpret relative, named, and localized natural-language datetime text.
 *
 * @param {string} value - Candidate natural expression.
 * @param {NaturalDateLocale} locale - Deterministic vocabulary and calendar rules.
 * @returns {string | undefined} Normalized datetime text, or undefined when unmatched.
 */
export const parseNaturalDateTime = (
  value: string,
  locale: NaturalDateLocale,
): string | undefined => {
  const source = currentLocalDateParts();
  const composed = applyAnchoredRelativeComposition(value, source, locale);
  if (composed !== undefined) {
    return formatAppliedNaturalDateTime(composed);
  }
  const currentPeriod = localeCalendarPeriod(value.trim().toLowerCase(), locale);
  if (currentPeriod?.direction === 0 && currentPeriod.unit === 'day') {
    return formatDateTimeText(formatDateParts(source), 17, 0, 0);
  }
  const relativeSequence = localeRelativeSequence(value.trim().toLowerCase(), locale);
  if (relativeSequence !== undefined) {
    const applied = applyRelativeSequence(source, relativeSequence);
    if (!applied.hasDate) {
      return undefined;
    }
    return formatAppliedNaturalDateTime(applied);
  }
  const dateOnly = parseNaturalDateParts(value, source, locale);
  if (dateOnly !== undefined) {
    return `${formatDateParts(dateOnly)} 00:00:00`;
  }

  const iso = parseIsoDateTime(value);
  if (iso !== undefined) {
    return iso;
  }

  const named = parseNamedNaturalDateTime(value, source, locale);
  if (named !== undefined) {
    return named;
  }

  return parseNaturalDateTimeComponents(value, source, locale);
};

const parseNaturalDateTimeComponents = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): string | undefined => {
  const natural = naturalDateTimeMatch(removeLocaleFillers(value, locale), locale);
  if (!natural) {
    return undefined;
  }
  const dateParts = parseNaturalDateParts(natural[1], source, locale);
  const hour = naturalTimeHour(Number(natural[2]), natural[6], locale);
  const minute = Number(natural[3] ?? '0');
  const second = Number(natural[4] ?? '0');
  if (dateParts === undefined || hour === undefined || !validTimeParts(minute, second)) {
    return undefined;
  }
  return formatDateTimeText(
    formatDateParts(dateParts),
    hour,
    minute,
    second,
    normalizedFraction(natural[5]),
  );
};

/**
 * Format a relative-date result while preserving whether input supplied a clock component.
 *
 * @param {AppliedRelativeSequence} applied - UTC value and component-presence metadata.
 * @returns {string} ISO date or space-separated datetime text.
 */
export const formatAppliedNaturalDateTime = (applied: AppliedRelativeSequence): string => {
  const date = formatDateParts(utcDateParts(applied.value));
  return applied.hasTime
    ? formatDateTimeText(
        date,
        applied.value.getUTCHours(),
        applied.value.getUTCMinutes(),
        applied.value.getUTCSeconds(),
      )
    : `${date} 00:00:00`;
};

/**
 * Resolve locale named times and weekday phrases against a supplied anchor date.
 *
 * @param {string} value - Natural-language expression.
 * @param {DateParts} source - Anchor calendar date.
 * @param {NaturalDateLocale} locale - Vocabulary and meridian rules.
 * @returns {string | undefined} Normalized datetime, or undefined when unmatched.
 */
export const parseNamedNaturalDateTime = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): string | undefined => {
  const normalized = removeLocaleFillers(value, locale);
  const lower = normalized.toLowerCase();
  for (const name of sortedRecordKeys(locale.namedTimes)) {
    const hour = locale.namedTimes[name];
    const dateText = lower.startsWith(`${name} `)
      ? normalized.slice(name.length).trim()
      : lower.endsWith(` ${name}`)
        ? normalized.slice(0, -name.length).trim()
        : undefined;
    if (!dateText) {
      continue;
    }
    const date = parseNaturalDateParts(dateText, source, locale);
    if (date !== undefined) {
      return formatDateTimeText(formatDateParts(date), hour, 0, 0);
    }
    if (name === 'eod' && locale.relativeBoundaries?.eom === 'month') {
      const components = localePlainRelativeSequence(dateText, locale);
      if (components?.some((component) => isDateUnit(component.unit))) {
        const relativeDate = applyDateComponents(
          utcDate(source.year, source.month - 1, source.day),
          components,
        );
        return formatDateTimeText(formatDateParts(utcDateParts(relativeDate)), hour, 0, 0);
      }
    }
  }
  return undefined;
};

/**
 * Match localized clock syntax and expose named capture groups for normalization.
 *
 * @param {string} value - Candidate clock expression.
 * @param {NaturalDateLocale} locale - Accepted separators and meridian markers.
 * @returns {RegExpExecArray | null} Match captures, or null when syntax is invalid.
 */
export const naturalDateTimeMatch = (
  value: string,
  locale: NaturalDateLocale,
): RegExpExecArray | null => {
  const separators = [...locale.timeSeparators]
    .sort((left, right) => right.length - left.length)
    .map(escapeRegex)
    .join('|');
  const meridians = sortedRecordKeys(locale.meridians).map(escapeRegex).join('|');
  const meridianCapture = meridians === '' ? '()' : `(${meridians})?`;
  const pattern = new RegExp(
    `^(.+?)\\s+(\\d{1,2})(?:(?:${separators})(\\d{1,2})(?:(?:${separators})(\\d{1,2})(?:\\.(\\d+))?)?)?\\s*${meridianCapture}$`,
    'iu',
  );
  const match = pattern.exec(value.trim());
  if (!match || (match[3] === undefined && !match[6])) {
    return null;
  }
  return match;
};

/**
 * Remove whole-word locale filler tokens without altering meaningful text.
 *
 * @param {string} value - Natural-language source.
 * @param {NaturalDateLocale} locale - Filler vocabulary.
 * @returns {string} Trimmed expression with whitespace normalized.
 */
export const removeLocaleFillers = (value: string, locale: NaturalDateLocale): string => {
  let normalized = value.trim();
  for (const filler of [...locale.fillers].sort((left, right) => right.length - left.length)) {
    normalized = normalized.replace(
      new RegExp(`(^|\\s)${escapeRegex(filler)}(?=\\s|$)`, 'giu'),
      '$1',
    );
  }
  return normalized.replace(/\s+/g, ' ').trim();
};

/**
 * Capture current host-local calendar date for relative datetime anchoring.
 *
 * @returns {DateParts} Local year, one-based month, and day at call time.
 */
export const currentLocalDateParts = (): DateParts => {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
};

/**
 * Resolve 24-hour or locale meridian clock hours with range validation.
 *
 * @param {number} hour - Parsed hour component.
 * @param {string | undefined} marker - Optional locale meridian token.
 * @param {NaturalDateLocale} locale - Meridian offsets.
 * @returns {number | undefined} Hour from 0 through 23, or undefined when invalid.
 */
export const naturalTimeHour = (
  hour: number,
  marker: string | undefined,
  locale: NaturalDateLocale,
): number | undefined => {
  if (!marker) {
    return hour >= 0 && hour <= 23 ? hour : undefined;
  }
  if (hour < 1 || hour > 12) {
    return undefined;
  }
  const offset = locale.meridians[marker.toLowerCase()];
  return offset === undefined ? undefined : (hour % 12) + offset;
};

/**
 * Parse supported ISO-like date and time syntax without timezone conversion.
 *
 * @param {string} value - Candidate ISO datetime token.
 * @returns {string | undefined} Normalized datetime text, or undefined when invalid.
 */
export const parseIsoDateTime = (value: string): string | undefined => {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      value,
    );
  if (!match) {
    return undefined;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? '0');
  if (
    !validDateParts(year, month, day) ||
    hour < 0 ||
    hour > 23 ||
    !validTimeParts(minute, second)
  ) {
    return undefined;
  }

  const timezone = normalizeTimezone(match[8]);
  if (match[8] !== undefined && timezone === undefined) {
    return undefined;
  }
  return formatDateTimeText(
    `${match[1]}-${match[2]}-${match[3]}`,
    hour,
    minute,
    second,
    normalizedFraction(match[7]),
    timezone,
  );
};
