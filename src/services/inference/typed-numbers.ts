import type { TypedOptions } from '@csv-types/inference';
import { stripWhitespace } from '@helpers/whitespace';
import { translateUnicodeDecimalDigits } from '@services/inference/typed-number-digits';
import { localeSymbols, resolveTypedLocale } from '@services/inference/typed-number-locale';
import type { DecimalContextValue, NormalizedTypedNumber } from '@services/inference/types';

export {
  TYPED_LOCALE_CACHE,
  localeSymbols,
  resolveTypedLocale,
  sameMaximizedLocale,
  validateTypedLocale,
} from '@services/inference/typed-number-locale';
export {
  UNICODE_DECIMAL_ZERO_CODE_POINTS,
  translateUnicodeDecimalDigits,
  unicodeDecimalDigit,
} from '@services/inference/typed-number-digits';

/**
 * Test whether localized numeric text passes leading-zero and finite-number inference rules.
 *
 * @param {string} value - Raw cell text.
 * @param {TypedOptions} options - Locale and leading-zero policy.
 * @returns {boolean} Whether numeric inference accepts token.
 */
export const isNumberToken = (value: string, options: TypedOptions = {}): boolean => {
  return parseTypedNumber(value, options) !== undefined;
};

/**
 * Parse localized numeric text after currency, percent, digit, and separator normalization.
 *
 * @param {string} value - Raw cell text.
 * @param {Pick<TypedOptions, 'locale' | 'noLeadingZeroes'>} options - Locale and identifier policy.
 * @returns {number | undefined} Parsed number, or undefined when token is invalid.
 */
export const parseTypedNumber = (
  value: string,
  options: Pick<TypedOptions, 'locale' | 'noLeadingZeroes'> = {},
): number | undefined => {
  const result = normalizeTypedNumber(value, options.locale);
  if (options.noLeadingZeroes && result.hasDisallowedLeadingZeroes) {
    return undefined;
  }
  const contextValue = typedDecimalContextText(result.normalized);
  return contextValue === undefined ? undefined : Number(contextValue);
};

/** Currency symbols stripped repeatedly from either edge before numeric parsing. */
export const TYPED_CURRENCY_SYMBOLS = [
  '؋',
  '$',
  'ƒ',
  '៛',
  '¥',
  '₡',
  '₱',
  '£',
  '€',
  '¢',
  '﷼',
  '₪',
  '₩',
  '₭',
  '₮',
  '₦',
  '฿',
  '₤',
  '₫',
] as const;

export type { DecimalContextValue, NormalizedTypedNumber } from '@services/inference/types';

/**
 * Produce canonical ASCII numeric text for downstream exact-decimal parsing.
 *
 * @param {string} value - Raw localized numeric token.
 * @param {string} locale - Locale controlling grouping and decimal marks.
 * @returns {string} Normalized text, even when later numeric validation fails.
 */
export const normalizeTypedNumberText = (value: string, locale = 'en_US'): string => {
  return normalizeTypedNumber(value, locale).normalized;
};

/**
 * Normalize numeric syntax and separately retain forbidden leading-zero state.
 *
 * @param {string} value - Raw localized numeric token.
 * @param {string} locale - Locale controlling grouping and decimal marks.
 * @returns {NormalizedTypedNumber} ASCII text and identifier-preservation signal.
 */
export const normalizeTypedNumber = (value: string, locale = 'en_US'): NormalizedTypedNumber => {
  const localeName = resolveTypedLocale(locale);
  const symbols = localeSymbols(localeName);
  let normalized = stripWhitespace(value).replace(/^%+|%+$/g, '');
  let negative = false;
  if (normalized.startsWith('-')) {
    negative = true;
    normalized = normalized.slice(1);
  }
  for (const symbol of TYPED_CURRENCY_SYMBOLS) {
    normalized = stripRepeatedEdgeSymbol(normalized, symbol);
  }

  normalized = normalized.replaceAll(symbols.group, '');
  if (symbols.decimal && symbols.decimal !== '.') {
    normalized = normalized.replaceAll(symbols.decimal, '.');
  }
  const hasDisallowedLeadingZeroes =
    normalized.length > 1 && normalized[0] === '0' && normalized[1] !== '.';
  normalized = translateUnicodeDecimalDigits(normalized);
  normalized = normalized.replaceAll('_', '');
  if (/^[+-]?nan\d*$/i.test(normalized)) {
    return {
      normalized: normalized.startsWith('+') ? normalized.slice(1) : normalized,
      hasDisallowedLeadingZeroes,
    };
  }
  if (!negative) {
    return { normalized, hasDisallowedLeadingZeroes };
  }
  if (/^[+-][+-]/.test(normalized)) {
    return { normalized: `-${normalized}`, hasDisallowedLeadingZeroes };
  }
  if (normalized.startsWith('-')) {
    return { normalized: normalized.slice(1), hasDisallowedLeadingZeroes };
  }
  if (normalized.startsWith('+')) {
    return { normalized: `-${normalized.slice(1)}`, hasDisallowedLeadingZeroes };
  }
  return { normalized: `-${normalized}`, hasDisallowedLeadingZeroes };
};

/**
 * Remove every repeated occurrence of one literal symbol from both text edges.
 *
 * @param {string} value - Source text.
 * @param {string} symbol - Literal prefix and suffix to strip.
 * @returns {string} Remaining middle text.
 */
export const stripRepeatedEdgeSymbol = (value: string, symbol: string): string => {
  let stripped = value;
  while (stripped.startsWith(symbol)) {
    stripped = stripped.slice(symbol.length);
  }
  while (stripped.endsWith(symbol)) {
    stripped = stripped.slice(0, -symbol.length);
  }
  return stripped;
};

/** Significant-digit precision used by typed decimal inference. */
export const TYPED_DECIMAL_PRECISION = 28;

/** Largest adjusted exponent accepted by default decimal context. */
export const TYPED_DECIMAL_EMAX = 999_999n;

/** Smallest exponent accepted after default precision adjustment. */
export const TYPED_DECIMAL_ETINY = -1_000_026n;

/** Largest exponent accepted before default context clamping. */
export const TYPED_DECIMAL_MAX_EMAX = 999_999_999_999_999_999n;

/** Smallest exponent accepted before default context clamping. */
export const TYPED_DECIMAL_MIN_ETINY = -1_999_999_999_999_999_997n;

/**
 * Normalize localized text and apply default exact-decimal context rules.
 *
 * @param {string} value - Raw localized numeric token.
 * @param {string | undefined} locale - Locale controlling separators and digits.
 * @returns {string | undefined} Canonical decimal text, or undefined when invalid.
 */
export const canonicalTypedDecimalText = (value: string, locale?: string): string | undefined => {
  const normalized = normalizeTypedNumberText(value, locale);
  return typedDecimalContextText(normalized);
};

/**
 * Apply precision, exponent, special-value, and half-even rounding to normalized text.
 *
 * @param {string} normalized - ASCII numeric text with no locale separators.
 * @returns {string | undefined} Canonical context value, or undefined when invalid or out of range.
 */
export const typedDecimalContextText = (normalized: string): string | undefined => {
  const special = typedDecimalSpecialValue(normalized);
  if (special !== undefined) return special;

  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(normalized);
  if (!match) {
    return undefined;
  }

  const parsed = typedDecimalContextParts(match);
  if (parsed === undefined) return undefined;
  let { digits, exponent } = parsed;

  const value: DecimalContextValue = {
    sign: match[1] === '-' ? '-' : '',
    digits,
    exponent,
  };
  if (digits === '0') {
    value.exponent = clampBigInt(exponent, TYPED_DECIMAL_ETINY, TYPED_DECIMAL_EMAX);
    return formatDecimalContextValue(value);
  }

  ({ digits, exponent } = roundedDecimalContext(digits, exponent));

  const adjustedExponent = exponent + BigInt(digits.length - 1);
  if (adjustedExponent > TYPED_DECIMAL_EMAX) {
    throw new Error("Overflow: [<class 'decimal.Overflow'>]");
  }

  value.digits = digits;
  value.exponent = exponent;
  return formatDecimalContextValue(value);
};

const typedDecimalSpecialValue = (normalized: string): string | undefined => {
  const quietNaN = /^([+-]?)nan(\d*)$/i.exec(normalized);
  if (quietNaN) {
    const payload = quietNaN[2].replace(/^0+/, '').slice(-TYPED_DECIMAL_PRECISION);
    return `${quietNaN[1] === '-' ? '-' : ''}NaN${payload}`;
  }
  const infinity = /^([+-]?)inf(?:inity)?$/i.exec(normalized);
  if (!infinity) return undefined;
  return infinity[1] === '-' ? '-Infinity' : 'Infinity';
};

const typedDecimalContextParts = (
  match: RegExpExecArray,
): { digits: string; exponent: bigint } | undefined => {
  const integer = match[2] ?? '';
  const fractional = match[3] ?? match[4] ?? '';
  const digits = `${integer}${fractional}`.replace(/^0+/, '') || '0';
  const exponent = BigInt(match[5] ?? '0') - BigInt(fractional.length);
  const adjusted = exponent + BigInt(digits.length - 1);
  if (adjusted > TYPED_DECIMAL_MAX_EMAX) return undefined;
  if (exponent < TYPED_DECIMAL_MIN_ETINY) return undefined;
  return { digits, exponent };
};

const roundedDecimalContext = (
  sourceDigits: string,
  sourceExponent: bigint,
): { digits: string; exponent: bigint } => {
  let digits = sourceDigits;
  let exponent = sourceExponent;
  const precisionPlaces = BigInt(Math.max(digits.length - TYPED_DECIMAL_PRECISION, 0));
  const minimumExponentPlaces =
    exponent < TYPED_DECIMAL_ETINY ? TYPED_DECIMAL_ETINY - exponent : 0n;
  const roundingPlaces =
    precisionPlaces > minimumExponentPlaces ? precisionPlaces : minimumExponentPlaces;
  if (roundingPlaces === 0n) return { digits, exponent };
  digits = roundDecimalToExponent(digits, roundingPlaces);
  exponent += roundingPlaces;
  if (digits.length > TYPED_DECIMAL_PRECISION) {
    digits = digits.slice(0, TYPED_DECIMAL_PRECISION);
    exponent += 1n;
  }
  return { digits, exponent };
};

/**
 * Choose plain or exponent notation for a finite context value.
 *
 * @param {DecimalContextValue} value - Sign, significant digits, and base-10 exponent.
 * @returns {string} Canonical decimal spelling.
 */
export const formatDecimalContextValue = (value: DecimalContextValue): string => {
  const adjustedExponent = BigInt(value.digits.length - 1) + value.exponent;

  if (value.exponent > 0n || adjustedExponent < -6n) {
    const coefficient =
      value.digits.length === 1 ? value.digits : `${value.digits[0]}.${value.digits.slice(1)}`;
    return `${value.sign}${coefficient}E${adjustedExponent >= 0n ? '+' : ''}${adjustedExponent}`;
  }

  const decimalIndex = BigInt(value.digits.length) + value.exponent;
  if (decimalIndex <= 0n) {
    return `${value.sign}0.${'0'.repeat(Number(-decimalIndex))}${value.digits}`;
  }
  if (decimalIndex < BigInt(value.digits.length)) {
    const index = Number(decimalIndex);
    return `${value.sign}${value.digits.slice(0, index)}.${value.digits.slice(index)}`;
  }
  return `${value.sign}${value.digits}${'0'.repeat(Number(decimalIndex) - value.digits.length)}`;
};

/**
 * Decide whether discarded decimal digits increment retained digits under half-even rounding.
 *
 * @param {string} kept - Retained significant digits.
 * @param {string} discarded - Digits removed at precision boundary.
 * @returns {boolean} Whether retained digits must be incremented.
 */
export const roundHalfEvenDecimalDigits = (kept: string, discarded: string): boolean => {
  const first = discarded[0] ?? '0';
  if (first > '5') {
    return true;
  }
  if (first < '5') {
    return false;
  }
  return /[1-9]/.test(discarded.slice(1)) || Number(kept.at(-1) ?? '0') % 2 === 1;
};

/**
 * Add one to an unsigned decimal digit string with carry propagation.
 *
 * @param {string} value - Nonempty decimal digits.
 * @returns {string} Incremented digits, possibly one character longer.
 */
export const incrementDecimalDigits = (value: string): string => {
  const digits = value.split('');
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    if (digits[index] !== '9') {
      digits[index] = String(Number(digits[index]) + 1);
      return digits.join('');
    }
    digits[index] = '0';
  }
  return `1${digits.join('')}`;
};

/**
 * Round a discarded digit sequence to a requested exponent boundary.
 *
 * @param {string} digits - Unsigned decimal digits being discarded.
 * @param {bigint} places - Count relative to digit length at rounding boundary.
 * @returns {string} Zero or one carry digit.
 */
export const roundDecimalToExponent = (digits: string, places: bigint): string => {
  const length = BigInt(digits.length);
  if (places > length) {
    return '0';
  }
  if (places === length) {
    const half = `5${'0'.repeat(digits.length - 1)}`;
    return digits > half ? '1' : '0';
  }

  const keptLength = digits.length - Number(places);
  const kept = digits.slice(0, keptLength);
  const discarded = digits.slice(keptLength);
  return roundHalfEvenDecimalDigits(kept, discarded) ? incrementDecimalDigits(kept) : kept;
};

/**
 * Restrict a bigint to inclusive context bounds.
 *
 * @param {bigint} value - Candidate value.
 * @param {bigint} minimum - Inclusive lower bound.
 * @param {bigint} maximum - Inclusive upper bound.
 * @returns {bigint} Original value or nearest bound.
 */
export const clampBigInt = (value: bigint, minimum: bigint, maximum: bigint): bigint => {
  return value < minimum ? minimum : value > maximum ? maximum : value;
};
