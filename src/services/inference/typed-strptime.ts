import { isOnlyWhitespace, WHITESPACE_CLASS } from '@helpers/whitespace';
import type { StrptimePart } from '@services/inference/types';

import {
  ENGLISH_MONTHS,
  englishMonthNumber,
  escapeRegex,
  formatDateParts,
  formatDateTimeText,
  normalizedFraction,
  normalizeTimezone,
  utcDate,
  validDateParts,
  validTimeParts,
} from './typed-date-utils.js';

export type { StrptimePart } from '@services/inference/types';

/**
 * Parse date or datetime text with supported Python strptime directives.
 *
 * @param {string} value - Candidate input text.
 * @param {string | undefined} format - Explicit directive format.
 * @param {boolean} datetime - Whether clock fields are allowed and emitted.
 * @returns {string | undefined} Normalized date/datetime, or undefined when invalid.
 */
export const parseStrptime = (
  value: string,
  format: string | undefined,
  datetime: boolean,
): string | undefined => {
  if (!format) {
    return undefined;
  }

  const compiled = compileStrptime(format);
  if (compiled === undefined) {
    return undefined;
  }
  const match = compiled.pattern.exec(value);
  if (!match) {
    return undefined;
  }

  const parts: Record<string, string> = {};
  compiled.parts.forEach((part, index) => {
    parts[part.key] = match[index + 1];
  });

  const dateParts = strptimeDateParts(parts);
  if (dateParts === undefined) return undefined;
  const { year, month, day } = dateParts;
  const hour = strptimeHour(parts.H, parts.I, parts.p);
  const minute = Number(parts.M ?? '0');
  const second = Number(parts.S ?? '0');
  if (hour === undefined || !validTimeParts(minute, second)) return undefined;
  const timezone = normalizeTimezone(parts.z);
  if (parts.z !== undefined && timezone === undefined) return undefined;
  const date = formatDateParts({ year, month, day });
  if (!datetime) return date;
  return formatDateTimeText(date, hour, minute, second, normalizedFraction(parts.f), timezone);
};

const strptimeDateParts = (
  parts: Readonly<Record<string, string>>,
): { year: number; month: number; day: number } | undefined => {
  let year = strptimeYear(parts.Y, parts.y);
  let month = strptimeMonth(parts.m, parts.b, parts.B);
  let day = Number(parts.d ?? '1');
  if (parts.j !== undefined) {
    const ordinal = Number(parts.j);
    if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > 366) {
      return undefined;
    }
    const ordinalDate = utcDate(year, 0, ordinal);
    year = ordinalDate.getUTCFullYear();
    month = ordinalDate.getUTCMonth() + 1;
    day = ordinalDate.getUTCDate();
  }
  if (!validDateParts(year, month, day)) {
    return undefined;
  }
  return { year, month, day };
};

/**
 * Compile supported directives into an anchored capture expression.
 *
 * @param {string} format - Python-style strptime format.
 * @returns {{ pattern: RegExp; parts: StrptimePart[] } | undefined} Compiled matcher, or undefined for unsupported syntax.
 */
export const compileStrptime = (
  format: string,
): { pattern: RegExp; parts: StrptimePart[] } | undefined => {
  const parts: StrptimePart[] = [];
  let pattern = '^';

  for (let index = 0; index < format.length; index += 1) {
    const char = format[index];
    if (char !== '%') {
      if (isOnlyWhitespace(char) && char !== '') {
        while (format[index + 1] !== undefined && isOnlyWhitespace(format[index + 1])) {
          index += 1;
        }
        pattern += `${WHITESPACE_CLASS}+`;
      } else {
        pattern += escapeRegex(char);
      }
      continue;
    }

    const token = format[index + 1] ?? '';
    index += 1;
    if (token === '%') {
      pattern += '%';
      continue;
    }
    const tokenPattern = strptimeTokenPattern(token);
    if (!tokenPattern) {
      return undefined;
    }
    parts.push({ key: token });
    pattern += `(${tokenPattern})`;
  }

  pattern += '$';
  return { pattern: new RegExp(pattern, 'iu'), parts };
};

/**
 * Map one supported strptime directive to its capture pattern.
 *
 * @param {string} token - Directive character without percent prefix.
 * @returns {string | undefined} Regular-expression fragment, or undefined when unsupported.
 */
export const strptimeTokenPattern = (token: string): string | undefined => {
  if (token === 'Y') {
    return '\\d{4}';
  }
  if (token === 'y') {
    return '\\d{2}';
  }
  if (
    token === 'm' ||
    token === 'd' ||
    token === 'H' ||
    token === 'I' ||
    token === 'M' ||
    token === 'S'
  ) {
    return '\\d{1,2}';
  }
  if (token === 'f') {
    return '\\d{1,6}';
  }
  if (token === 'j') {
    return '\\d{1,3}';
  }
  if (token === 'b') {
    return 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';
  }
  if (token === 'B') {
    return ENGLISH_MONTHS.join('|');
  }
  if (token === 'p') {
    return 'AM|PM';
  }
  if (token === 'z') {
    return 'Z|[+-]\\d{2}:?\\d{2}';
  }
  return undefined;
};

/**
 * Resolve numeric, abbreviated, or full English month captures.
 *
 * @param {string | undefined} numericMonth - Numeric month capture.
 * @param {string | undefined} abbreviatedMonth - Three-letter month capture.
 * @param {string | undefined} fullMonth - Full English month capture.
 * @returns {number} One-based month, defaulting to January when absent.
 */
export const strptimeMonth = (
  numericMonth: string | undefined,
  abbreviatedMonth: string | undefined,
  fullMonth: string | undefined,
): number => {
  if (numericMonth !== undefined) {
    return Number(numericMonth);
  }
  return englishMonthNumber(abbreviatedMonth ?? fullMonth ?? '') ?? 1;
};

/**
 * Resolve full or two-digit year captures using Python's pivot window.
 *
 * @param {string | undefined} fullYear - Four-digit year capture.
 * @param {string | undefined} shortYear - Two-digit year capture.
 * @returns {number} Full year, defaulting to 1900 when absent.
 */
export const strptimeYear = (
  fullYear: string | undefined,
  shortYear: string | undefined,
): number => {
  if (fullYear) {
    return Number(fullYear);
  }
  if (shortYear === undefined) {
    return 1900;
  }
  const value = Number(shortYear);
  return value >= 69 ? 1900 + value : 2000 + value;
};

/**
 * Resolve 24-hour or 12-hour clock captures with meridian conversion.
 *
 * @param {string | undefined} hour24 - Twenty-four-hour capture.
 * @param {string | undefined} hour12 - Twelve-hour capture.
 * @param {string | undefined} marker - AM or PM capture.
 * @returns {number | undefined} Hour from 0 through 23, or undefined when invalid.
 */
export const strptimeHour = (
  hour24: string | undefined,
  hour12: string | undefined,
  marker: string | undefined,
): number | undefined => {
  if (hour24 !== undefined) {
    const hour = Number(hour24);
    return hour >= 0 && hour <= 23 ? hour : undefined;
  }
  if (hour12 !== undefined) {
    const hour = Number(hour12);
    if (hour < 1 || hour > 12) {
      return undefined;
    }
    if (!marker) {
      return hour % 12;
    }
    return marker.toUpperCase() === 'PM' ? (hour % 12) + 12 : hour % 12;
  }
  return 0;
};
