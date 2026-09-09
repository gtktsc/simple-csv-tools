import { canonicalTypedDecimalText } from '@services/inference/typed';

/**
 * Return a stable Decimal equality identity. `null` denotes unmatchable NaN;
 * `undefined` denotes text that is not a typed number.
 *
 * @param {string} value - Candidate decimal token.
 * @param {string | undefined} locale - Locale controlling separators and digits.
 * @returns {string | null | undefined} Canonical key, null for NaN, or undefined when invalid.
 */
export const exactTypedDecimalKey = (value: string, locale?: string): string | null | undefined => {
  const normalized = canonicalTypedDecimalText(value, locale);
  if (normalized === undefined) {
    return undefined;
  }
  if (/^[+-]?nan\d*$/i.test(normalized)) {
    return null;
  }
  const infinity = /^([+-]?)(?:inf(?:inity)?)$/i.exec(normalized);
  if (infinity) {
    return infinity[1] === '-' ? 'infinity:-' : 'infinity:+';
  }
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(
    normalized,
  ) as RegExpExecArray;
  const fractional = match[3] ?? match[4] ?? '';
  let digits = `${match[2] ?? '0'}${fractional}`.replace(/^0+/, '') || '0';
  if (digits === '0') {
    return 'finite:0';
  }
  let exponent = BigInt(match[5] ?? '0') - BigInt(fractional.length);
  const trailingZeroes = /0+$/.exec(digits)?.[0].length ?? 0;
  if (trailingZeroes > 0) {
    digits = digits.slice(0, -trailingZeroes);
    exponent += BigInt(trailingZeroes);
  }
  const sign = match[1] === '-' ? '-' : '+';
  return `finite:${sign}${digits}e${exponent}`;
};
