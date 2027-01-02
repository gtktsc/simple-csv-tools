import type { TypedOptions } from '@csv-types/inference';
import { expandTypedDecimalText } from '@services/inference/decimal-text';
import { normalizeTypedNumberText } from '@services/inference/typed';

const MAX_EXPONENT = 40;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/**
 * Returns the exact digits of a whole number such as `1,000`, `2.0`, or `1e3`.
 *
 * @param {string} value - Numeric token.
 * @param {Pick<TypedOptions, 'locale'>} options - Locale for decimal and grouping marks.
 * @returns {string | undefined} Signed digits, or undefined when the value has a fraction.
 */
export const wholeNumberText = (
  value: string,
  options: Pick<TypedOptions, 'locale'> = {},
): string | undefined => {
  const exponent = /[eE]([+-]?\d+)$/.exec(normalizeTypedNumberText(value, options.locale))?.[1];
  if (exponent !== undefined && Math.abs(Number(exponent)) > MAX_EXPONENT) return undefined;
  const digits = expandTypedDecimalText(value, options.locale)?.replace(/\.0*$/, '');
  if (digits === undefined || digits.includes('.')) return undefined;
  return digits === '-0' ? '0' : digits;
};

/**
 * Returns the digits of a whole number that fits a signed 64-bit integer.
 *
 * @param {string} value - Numeric token.
 * @param {Pick<TypedOptions, 'locale'>} options - Locale for decimal and grouping marks.
 * @returns {string | undefined} Signed digits, or undefined when the value does not fit.
 */
export const int64Text = (
  value: string,
  options: Pick<TypedOptions, 'locale'> = {},
): string | undefined => {
  const digits = wholeNumberText(value, options);
  if (digits === undefined) return undefined;
  const integer = BigInt(digits);
  return integer >= INT64_MIN && integer <= INT64_MAX ? digits : undefined;
};
