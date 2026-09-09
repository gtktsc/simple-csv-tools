import type { NaturalDateLocale } from '@helpers/natural-date-locales';
import { applyRelativeComponent, daysInMonth } from '@services/inference/typed-natural-apply';
import {
  isDateUnit,
  RelativeComponent,
  sortedRecordKeys,
} from '@services/inference/typed-natural-sequence';

import { addDateDays, utcDate } from './typed-date-utils.js';

import type { DateParts } from './typed-date-utils.js';

/** Modifiers whose weekday meaning follows calendar periods rather than nearest occurrence. */
export const NATURAL_DATE_CALENDAR_WEEKDAY_MODIFIERS = new Set([
  'this',
  'next',
  'last',
  'prior',
  'previous',
]);

/**
 * Apply only calendar units from a relative component sequence.
 *
 * @param {Date} source - UTC date copied before changes.
 * @param {readonly RelativeComponent[]} components - Mixed calendar and clock components.
 * @returns {Date} Result after date-unit components in source order.
 */
export const applyDateComponents = (
  source: Date,
  components: readonly RelativeComponent[],
): Date => {
  let value = source;
  for (const component of components) {
    if (!isDateUnit(component.unit)) {
      continue;
    }
    value = applyRelativeComponent(value, component) ?? value;
  }
  return value;
};

/**
 * Copy UTC clock fields from source into mutable target date.
 *
 * @param {Date} target - Date whose clock fields are mutated.
 * @param {Date} source - Date providing hour through millisecond.
 * @returns {void}
 */
export const copyUtcTime = (target: Date, source: Date): void => {
  target.setUTCHours(
    source.getUTCHours(),
    source.getUTCMinutes(),
    source.getUTCSeconds(),
    source.getUTCMilliseconds(),
  );
};

/**
 * Resolve end of source month or year without mutating input components.
 *
 * @param {DateParts} source - Anchor date.
 * @param {'month' | 'year'} boundary - Calendar boundary kind.
 * @returns {DateParts} Last day of selected period.
 */
export const relativeBoundaryDate = (source: DateParts, boundary: 'month' | 'year'): DateParts => {
  return boundary === 'month'
    ? { ...source, day: daysInMonth(source.year, source.month) }
    : { year: source.year, month: 12, day: 31 };
};

/**
 * Resolve previous/current/next occurrence of a Monday-based weekday index.
 *
 * @param {DateParts} source - Anchor date.
 * @param {-1 | 0 | 1 | undefined} direction - Relative direction or nearest upcoming default.
 * @param {number} target - Monday-based weekday index from 0 through 6.
 * @returns {DateParts | undefined} Resolved date, or undefined outside supported years.
 */
export const relativeWeekday = (
  source: DateParts,
  direction: -1 | 0 | 1 | undefined,
  target: number,
): DateParts | undefined => {
  const current = (utcDate(source.year, source.month - 1, source.day).getUTCDay() + 6) % 7;
  const base = target - current;
  let offset: number;
  if (direction === undefined) {
    offset = base > 0 ? base : base + 7;
  } else if (direction === 1) {
    offset = base + 7;
  } else if (direction === 0) {
    offset = base;
  } else {
    offset = base - 7;
    if (offset < -7) {
      offset += 7;
    }
  }
  return addDateDays(source, offset);
};

/**
 * Parse an optional locale modifier followed by a weekday alias.
 *
 * @param {string} value - Candidate weekday phrase.
 * @param {NaturalDateLocale} locale - Modifier and weekday aliases.
 * @returns {{ direction: -1 | 0 | 1 | undefined; index: number } | undefined} Direction and Monday-based index.
 */
export const localeWeekday = (
  value: string,
  locale: NaturalDateLocale,
): { direction: -1 | 0 | 1 | undefined; index: number } | undefined => {
  let weekdayText = value;
  let direction: -1 | 0 | 1 | undefined;
  for (const modifier of sortedRecordKeys(locale.modifiers)) {
    if (weekdayText.startsWith(`${modifier} `)) {
      direction = NATURAL_DATE_CALENDAR_WEEKDAY_MODIFIERS.has(modifier)
        ? locale.modifiers[modifier]
        : 0;
      weekdayText = weekdayText.slice(modifier.length).trim();
      break;
    }
  }
  const index = locale.weekdays.findIndex((aliases) => aliases.includes(weekdayText));
  return index < 0 ? undefined : { direction, index };
};

export { addDateDays } from './typed-date-utils.js';
