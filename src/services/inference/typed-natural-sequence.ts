import type { NaturalDateLocale, NaturalDateUnit } from '@helpers/natural-date-locales';
import type { NaturalDateDateUnit, RelativeComponent } from '@services/inference/types';

import { escapeRegex } from './typed-date-utils.js';

export type {
  AppliedRelativeSequence,
  NaturalDateDateUnit,
  RelativeComponent,
} from '@services/inference/types';

/**
 * Parse locale quantity/unit sequences with optional relative prefixes and suffixes.
 *
 * @param {string} value - Candidate relative expression.
 * @param {NaturalDateLocale} locale - Quantity, unit, and direction vocabulary.
 * @returns {RelativeComponent[] | undefined} Ordered signed components, or undefined when invalid.
 */
export const localeRelativeSequence = (
  value: string,
  locale: NaturalDateLocale,
): RelativeComponent[] | undefined => {
  if (value.includes('+')) {
    return undefined;
  }
  const { body, suffixDirection } = relativeAffixes(value, locale);
  const components = relativeComponents(body, relativeTokenPattern(locale), locale);
  if (components === undefined) return undefined;
  applyRelativeSuffix(components, suffixDirection);
  return components;
};

const relativeAffixes = (
  value: string,
  locale: NaturalDateLocale,
): { body: string; suffixDirection: -1 | 0 | 1 | undefined } => {
  let body = value;
  let suffixDirection: -1 | 0 | 1 | undefined;
  for (const prefix of sortedRecordKeys(locale.relativePrefixes)) {
    if (body.startsWith(`${prefix} `)) {
      body = body.slice(prefix.length).trim();
      break;
    }
  }
  for (const suffix of sortedRecordKeys(locale.relativeSuffixes)) {
    if (body.endsWith(` ${suffix}`)) {
      suffixDirection = locale.relativeSuffixes[suffix];
      body = body.slice(0, -(suffix.length + 1)).trim();
      break;
    }
  }
  return { body, suffixDirection };
};

const relativeTokenPattern = (locale: NaturalDateLocale): RegExp => {
  const units = Object.values(locale.units)
    .flatMap((aliases) => aliases ?? [])
    .filter((alias, index, aliases) => aliases.indexOf(alias) === index)
    .sort((left, right) => right.length - left.length)
    .map(escapeRegex)
    .join('|');
  const numbers = sortedRecordKeys(locale.numbers).map(escapeRegex).join('|');
  const decimalMark = escapeRegex(locale.decimalMark);
  return new RegExp(
    `(-?(?:\\d+(?:${decimalMark}\\d+)?|${numbers}))(\\s*)(${units})(?=\\s|$)`,
    'giu',
  );
};

const relativeComponents = (
  body: string,
  tokenPattern: RegExp,
  locale: NaturalDateLocale,
): RelativeComponent[] | undefined => {
  const components: RelativeComponent[] = [];
  let cursor = 0;
  for (const match of body.matchAll(tokenPattern)) {
    const index = match.index;
    if (!/^\s*$/.test(body.slice(cursor, index))) return undefined;
    const quantityText = match[1];
    const separator = match[2];
    const unitText = match[3];
    if (!validRelativeTokenParts(quantityText, separator, components.length)) return undefined;
    const unit = localeUnit(unitText.toLowerCase(), locale) as NaturalDateUnit;
    const quantity = localeRelativeQuantity(quantityText, locale);
    components.push({ quantity, unit });
    cursor = index + match[0].length;
  }
  return components.length > 0 && /^\s*$/.test(body.slice(cursor)) ? components : undefined;
};

const validRelativeTokenParts = (
  quantityText: string | undefined,
  separator: string | undefined,
  componentCount: number,
): quantityText is string => {
  const definedQuantity = quantityText as string;
  const definedSeparator = separator as string;
  const unsignedQuantity = definedQuantity.startsWith('-')
    ? definedQuantity.slice(1)
    : definedQuantity;
  if (!/^\d/.test(unsignedQuantity) && definedSeparator === '') return false;
  return componentCount === 0 || !definedQuantity.startsWith('-');
};

const applyRelativeSuffix = (
  components: RelativeComponent[],
  suffixDirection: -1 | 0 | 1 | undefined,
): void => {
  if (suffixDirection === undefined) return;
  const last = components.at(-1);
  if (last !== undefined) last.quantity *= suffixDirection;
};

/**
 * Parse locale decimal or named quantity text with optional negative sign.
 *
 * @param {string} value - Candidate quantity token.
 * @param {NaturalDateLocale} locale - Decimal mark and named numbers.
 * @returns {number} Parsed quantity, or zero when named text is unknown.
 */
export const localeRelativeQuantity = (value: string, locale: NaturalDateLocale): number => {
  const sign = value.startsWith('-') ? -1 : 1;
  const unsigned = sign === -1 ? value.slice(1) : value;
  const numericPattern = new RegExp(`^\\d+(?:${escapeRegex(locale.decimalMark)}\\d+)?$`);
  if (numericPattern.test(unsigned)) {
    return sign * Number(unsigned.replace(locale.decimalMark, '.'));
  }
  return sign === -1 ? 0 : (locale.numbers[unsigned.toLowerCase()] ?? 0);
};

/**
 * Resolve one locale alias to a canonical natural-date unit.
 *
 * @param {string} value - Lowercase unit token.
 * @param {NaturalDateLocale} locale - Unit alias tables.
 * @returns {NaturalDateUnit | undefined} Canonical unit, or undefined when unmatched.
 */
export const localeUnit = (
  value: string,
  locale: NaturalDateLocale,
): NaturalDateUnit | undefined => {
  for (const [unit, aliases] of localeUnitEntries(locale)) {
    if (aliases.includes(value)) {
      return unit;
    }
  }
  return undefined;
};

/**
 * Expose configured locale units as typed entries in object insertion order.
 *
 * @param {NaturalDateLocale} locale - Unit alias tables.
 * @returns {Array<[NaturalDateUnit, readonly string[]]>} Canonical units and aliases.
 */
export const localeUnitEntries = (
  locale: NaturalDateLocale,
): Array<[NaturalDateUnit, readonly string[]]> => {
  return Object.entries(locale.units) as Array<[NaturalDateUnit, readonly string[]]>;
};

/**
 * Sort record keys longest-first so multiword locale tokens match before prefixes.
 *
 * @param {Readonly<Record<string, unknown>>} record - Vocabulary record.
 * @returns {string[]} New longest-first key array.
 */
export const sortedRecordKeys = (record: Readonly<Record<string, unknown>>): string[] => {
  return Object.keys(record).sort((left, right) => right.length - left.length);
};

/**
 * Narrow natural-date units to calendar-changing units.
 *
 * @param {NaturalDateUnit} unit - Canonical duration unit.
 * @returns {boolean} Whether unit changes calendar date rather than clock time.
 */
export const isDateUnit = (unit: NaturalDateUnit): unit is NaturalDateDateUnit => {
  return unit === 'day' || unit === 'week' || unit === 'month' || unit === 'year';
};
