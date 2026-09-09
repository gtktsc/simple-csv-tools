import type { NaturalDateLocale } from '@helpers/natural-date-locales';
import {
  applyRelativeSequence,
  localeCalendarPeriod,
  parseAbsoluteDateParts,
  relativeCalendarPeriod,
} from '@services/inference/typed-natural-apply';
import {
  addDateDays,
  applyDateComponents,
  copyUtcTime,
  localeWeekday,
  relativeBoundaryDate,
  relativeWeekday,
} from '@services/inference/typed-natural-calendar';
import {
  isDateUnit,
  localeRelativeSequence,
  sortedRecordKeys,
} from '@services/inference/typed-natural-sequence';
import type {
  AppliedRelativeSequence,
  DateParts,
  RelativeComponent,
  RelativeDateAnchor,
  RelativeDateComposition,
} from '@services/inference/types';

import { utcDate } from './typed-date-utils.js';

export type {
  RelativeDateAnchor,
  RelativeDateAnchorKind,
  RelativeDateComposition,
} from '@services/inference/types';

/** Default UTC hour assigned when natural expressions introduce clock units. */
export const NATURAL_DATE_START_HOUR = 9;

/**
 * Parse and apply a relative sequence combined with an explicit or named date anchor.
 *
 * @param {string} value - Natural-language expression.
 * @param {DateParts} source - Default date used for relative anchors.
 * @param {NaturalDateLocale} locale - Vocabulary and calendar rules.
 * @returns {AppliedRelativeSequence | undefined} Applied UTC value, or undefined when unmatched.
 */
export const applyAnchoredRelativeComposition = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): AppliedRelativeSequence | undefined => {
  const composition = findAnchoredRelativeComposition(value, source, locale);
  if (composition === undefined) {
    return undefined;
  }

  const { anchor, components, sequenceFirst } = composition;
  if (anchor.kind === 'absolute') {
    const applied = applyRelativeSequence(source, components);
    const result = utcDate(anchor.parts.year, anchor.parts.month - 1, anchor.parts.day);
    if (applied.hasTime) {
      copyUtcTime(result, applied.value);
    }
    return { value: result, hasDate: true, hasTime: applied.hasTime };
  }

  if (anchor.kind === 'day-offset') {
    let result = utcDate(anchor.parts.year, anchor.parts.month - 1, anchor.parts.day);
    result = applyDateComponents(result, components);
    const hasTime = components.some((component) => !isDateUnit(component.unit));
    if (hasTime) {
      result.setUTCHours(NATURAL_DATE_START_HOUR, 0, 0, 0);
    }
    return { value: result, hasDate: true, hasTime };
  }

  if (anchor.kind === 'boundary') {
    if (!sequenceFirst) {
      const hasDateComponent = components.some((component) => isDateUnit(component.unit));
      if (!hasDateComponent) {
        return {
          value: utcDate(anchor.parts.year, anchor.parts.month - 1, anchor.parts.day),
          hasDate: true,
          hasTime: false,
        };
      }
      const applied = applyRelativeSequence(source, components, NATURAL_DATE_START_HOUR);
      const result = utcDate(anchor.parts.year, anchor.parts.month - 1, anchor.parts.day);
      if (applied.hasTime) {
        copyUtcTime(result, applied.value);
      }
      return { value: result, hasDate: true, hasTime: applied.hasTime };
    }
    const applied = applyRelativeSequence(anchor.parts, components, NATURAL_DATE_START_HOUR);
    return { ...applied, hasDate: true };
  }

  if (anchor.kind === 'weekday') {
    const hasDateComponent = components.some((component) => isDateUnit(component.unit));
    const base = hasDateComponent ? source : anchor.parts;
    const applied = applyRelativeSequence(base, components);
    return { ...applied, hasDate: true };
  }

  const applied = applyRelativeSequence(anchor.parts, components, NATURAL_DATE_START_HOUR);
  return { ...applied, hasDate: true };
};

/**
 * Split natural text around candidate boundaries and retain a valid anchor/sequence pair.
 *
 * @param {string} value - Natural-language expression.
 * @param {DateParts} source - Default date used for named anchors.
 * @param {NaturalDateLocale} locale - Vocabulary and calendar rules.
 * @returns {RelativeDateComposition | undefined} Parsed composition without applying it.
 */
export const findAnchoredRelativeComposition = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): RelativeDateComposition | undefined => {
  const normalized = value.trim().replace(/\s+/g, ' ');
  for (const separator of normalized.matchAll(/\s+/g)) {
    const index = separator.index;
    const rightIndex = index + separator[0].length;
    const left = normalized.slice(0, index);
    const right = normalized.slice(rightIndex);

    const leftAnchor = parseRelativeDateAnchor(left, source, locale);
    const rightSequence = localePlainRelativeSequence(right, locale);
    if (leftAnchor !== undefined && rightSequence !== undefined) {
      return { anchor: leftAnchor, components: rightSequence, sequenceFirst: false };
    }

    const leftSequence = localePlainRelativeSequence(left, locale);
    const rightAnchor = parseRelativeDateAnchor(right, source, locale);
    if (leftSequence !== undefined && rightAnchor !== undefined) {
      return { anchor: rightAnchor, components: leftSequence, sequenceFirst: true };
    }
  }
  return undefined;
};

/**
 * Resolve absolute dates, named days, weekdays, calendar periods, and boundaries.
 *
 * @param {string} value - Candidate anchor text.
 * @param {DateParts} source - Date used for relative calculations.
 * @param {NaturalDateLocale} locale - Vocabulary and date ordering.
 * @returns {RelativeDateAnchor | undefined} Resolved anchor and strategy.
 */
export const parseRelativeDateAnchor = (
  value: string,
  source: DateParts,
  locale: NaturalDateLocale,
): RelativeDateAnchor | undefined => {
  const absolute = parseAbsoluteDateParts(value, locale);
  if (absolute !== undefined) {
    return { kind: 'absolute', parts: absolute };
  }

  const lower = value.trim().toLowerCase();
  const boundary = locale.relativeBoundaries?.[lower];
  if (boundary !== undefined) {
    return { kind: 'boundary', parts: relativeBoundaryDate(source, boundary) };
  }

  const offset = locale.dayOffsets[lower];
  if (offset !== undefined) {
    const parts = addDateDays(source, offset);
    return parts === undefined ? undefined : { kind: 'day-offset', parts };
  }

  const weekday = localeWeekday(lower, locale);
  if (weekday !== undefined) {
    const parts = relativeWeekday(source, weekday.direction, weekday.index);
    if (parts !== undefined) {
      return {
        kind: weekday.direction === undefined ? 'weekday' : 'calendar',
        parts,
      };
    }
  }

  const period = localeCalendarPeriod(lower, locale);
  if (period !== undefined) {
    const parts = relativeCalendarPeriod(source, period.direction, period.unit);
    return parts === undefined ? undefined : { kind: 'calendar', parts };
  }
  return undefined;
};

/**
 * Parse a relative quantity/unit sequence that has no prefix or suffix direction marker.
 *
 * @param {string} value - Candidate relative sequence.
 * @param {NaturalDateLocale} locale - Quantity and unit aliases.
 * @returns {RelativeComponent[] | undefined} Ordered components, or undefined when decorated.
 */
export const localePlainRelativeSequence = (
  value: string,
  locale: NaturalDateLocale,
): RelativeComponent[] | undefined => {
  const normalized = value.trim().toLowerCase();
  if (
    normalized.startsWith('-') ||
    sortedRecordKeys(locale.relativePrefixes).some((prefix) =>
      normalized.startsWith(`${prefix} `),
    ) ||
    sortedRecordKeys(locale.relativeSuffixes).some((suffix) => normalized.endsWith(` ${suffix}`))
  ) {
    return undefined;
  }
  const components = localeRelativeSequence(normalized, locale);
  return components?.every((component) => component.quantity >= 0) ? components : undefined;
};
