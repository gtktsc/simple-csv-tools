import { normalizeTypedNumberText } from '@services/inference/typed';

/**
 * Expand localized decimal text and exponent notation into a plain decimal representation.
 *
 * @param {string} value - Candidate numeric token.
 * @param {string | undefined} locale - Locale controlling decimal and grouping marks.
 * @returns {string | undefined} Expanded signed decimal, or undefined for invalid input.
 */
export const expandTypedDecimalText = (
  value: string,
  locale: string | undefined,
): string | undefined => {
  const normalized = normalizeTypedNumberText(value, locale);
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(normalized);
  if (!match) {
    return undefined;
  }

  const sign = match[1] === '-' ? '-' : '';
  const integer = match[2] ?? '0';
  const fractional = match[3] ?? match[4] ?? '';
  const exponent = Number(match[5] ?? '0');
  const digits = `${integer}${fractional}`.replace(/^0+(?=\d)/, '');
  const scale = fractional.length - exponent;

  if (scale <= 0) {
    return `${sign}${digits}${'0'.repeat(Math.abs(scale))}`;
  }
  if (scale >= digits.length) {
    return `${sign}0.${'0'.repeat(scale - digits.length)}${digits}`;
  }

  const split = digits.length - scale;
  const whole = digits.slice(0, split).replace(/^0+(?=\d)/, '');
  return `${sign}${whole}.${digits.slice(split)}`;
};

/**
 * Count significant fractional places after locale normalization and trailing-zero removal.
 *
 * @param {string} value - Candidate numeric token.
 * @param {string | undefined} locale - Locale controlling decimal and grouping marks.
 * @returns {number} Significant scale, or zero when token is invalid or integral.
 */
export const typedDecimalPlaces = (value: string, locale: string | undefined): number => {
  const text = expandTypedDecimalText(value, locale);
  if (text === undefined) {
    return 0;
  }
  const decimal = /\.(\d+)/.exec(text);
  return decimal?.[1].replace(/0+$/, '').length ?? 0;
};
