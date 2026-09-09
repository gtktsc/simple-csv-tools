import { translateUnicodeDecimalDigits } from '@services/inference/typed';

const NUMBER_TRIM = /^\p{White_Space}+|\p{White_Space}+$/gu;
const DIGIT =
  /^(?:\p{Nd}|[\u00b2-\u00b3\u00b9\u1369-\u1371\u19da\u2070\u2074-\u2079\u2080-\u2089\u2460-\u2468\u2474-\u247c\u2488-\u2490\u24ea\u24f5-\u24fd\u24ff\u2776-\u277e\u2780-\u2788\u278a-\u2792\u{10a40}-\u{10a43}\u{10e60}-\u{10e68}\u{11052}-\u{1105a}\u{1f100}-\u{1f10a}])+$/u;

/**
 * Test whether text contains only supported Unicode digit characters.
 *
 * @param {string} value - Candidate token.
 * @returns {boolean} Whether every character has digit semantics.
 */
export const isDigitString = (value: string): boolean => {
  return DIGIT.test(value);
};

/**
 * Test whether text is a nonempty unsigned Unicode decimal integer.
 *
 * @param {string} value - Candidate token.
 * @returns {boolean} Whether token contains only decimal digits.
 */
export const isDecimalInteger = (value: string): boolean => {
  return /^\p{Nd}+$/u.test(value);
};

/**
 * Parse a signed integer token after whitespace and underscore normalization.
 *
 * @param {string} value - Candidate token.
 * @returns {number | undefined} Numeric integer, or undefined for invalid syntax.
 */
export const parseNumericInteger = (value: string): number | undefined => {
  const normalized = normalizeIntegerText(value);
  return normalized === undefined ? undefined : Number(normalized);
};

/**
 * Canonicalize a signed integer token without losing arbitrary-precision digits.
 *
 * @param {string} value - Candidate token with optional single underscores.
 * @returns {string | undefined} Base-10 bigint text, or undefined for invalid syntax.
 */
export const normalizeIntegerText = (value: string): string | undefined => {
  const normalized = normalizeNumberText(value);
  if (!/^[+-]?\d(?:_?\d)*$/.test(normalized)) {
    return undefined;
  }
  return BigInt(normalized.replaceAll('_', '')).toString();
};

/**
 * Parse Python-style finite, infinity, and NaN float spellings.
 *
 * @param {string} value - Candidate float token.
 * @returns {number | undefined} Parsed number, or undefined for invalid syntax.
 */
export const parseNumericFloat = (value: string): number | undefined => {
  const normalized = normalizeNumberText(value);
  if (/^[+]?inf(?:inity)?$/i.test(normalized)) {
    return Number.POSITIVE_INFINITY;
  }
  if (/^-inf(?:inity)?$/i.test(normalized)) {
    return Number.NEGATIVE_INFINITY;
  }
  if (/^[+-]?nan$/i.test(normalized)) {
    return Number.NaN;
  }
  if (
    !/^[+-]?(?:(?:\d(?:_?\d)*(?:\.(?:\d(?:_?\d)*)?)?)|(?:\.\d(?:_?\d)*))(?:e[+-]?\d(?:_?\d)*)?$/i.test(
      normalized,
    )
  ) {
    return undefined;
  }
  return Number(normalized.replaceAll('_', ''));
};

/**
 * Format a number with lowercase special values and normalized exponents.
 *
 * @param {number} value - Number to serialize.
 * @returns {string} Stable decimal, exponential, infinity, or NaN text.
 */
export const formatNumericFloat = (value: number): string => {
  if (Number.isNaN(value)) return 'nan';
  if (value === Number.POSITIVE_INFINITY) return 'inf';
  if (value === Number.NEGATIVE_INFINITY) return '-inf';
  if (Object.is(value, -0)) return '-0.0';

  const absolute = Math.abs(value);
  if (Number.isInteger(value)) {
    return absolute >= 1e16 ? formatExponential(value) : `${value}.0`;
  }
  return absolute !== 0 && absolute < 1e-4 ? formatExponential(value) : String(value);
};

const formatExponential = (value: number): string => {
  return value.toExponential().replace(/e([+-])(\d)$/, 'e$10$2');
};

const normalizeNumberText = (value: string): string => {
  return translateUnicodeDecimalDigits(value.replace(NUMBER_TRIM, ''));
};
