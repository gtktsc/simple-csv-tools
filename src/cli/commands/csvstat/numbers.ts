import type { ColumnStat, CsvstatArgs, RawJson, TimeDeltaStatValue } from '@csv-types/csvstat';
import { jsonFloatText } from '@helpers/json-values';
import { expandTypedDecimalText } from '@services/inference/decimal-text';
import {
  formatTimeDeltaMicroseconds,
  normalizeTypedNumberText,
  parseTypedNumber,
  timeDeltaMicrosecondsToSeconds,
  type TypedOptions,
} from '@services/inference/typed';

/**
 * Computes a sorted numeric median, retaining exact decimal addition for even counts.
 *
 * @param {Array<{ text: string; value: number }>} values - Sorted source text and parsed values.
 * @param {Pick<TypedOptions, 'locale'>} options - Locale used for exact decimal parsing.
 * @returns {number | undefined} Median, or undefined for an empty column.
 */
export const medianValue = (
  values: Array<{ text: string; value: number }>,
  options: Pick<TypedOptions, 'locale'>,
): number | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const middle = Math.floor(values.length / 2);
  if (values.length % 2 === 1) {
    return values[middle].value;
  }
  const exact = exactDecimalSum([values[middle - 1].text, values[middle].text], options);
  if (exact !== undefined) {
    return exact / 2;
  }
  return (values[middle - 1].value + values[middle].value) / 2;
};

/**
 * Computes sample standard deviation with scaled integers when precision is bounded.
 * Falls back to floating-point arithmetic otherwise.
 *
 * @param {string[]} values - Present numeric cell texts.
 * @param {Pick<TypedOptions, 'locale'>} options - Locale used for number parsing.
 * @returns {number | undefined} Sample deviation, NaN, or undefined when unsupported.
 */
export const standardDeviation = (
  values: string[],
  options: Pick<TypedOptions, 'locale'>,
): number | undefined => {
  const numbers = values.map((value) => parseTypedNumber(value, options) as number);
  if (numbers.some((value) => Number.isNaN(value))) {
    return Number.NaN;
  }
  if (numbers.some((value) => !Number.isFinite(value))) {
    return undefined;
  }
  if (values.length < 2) {
    return undefined;
  }
  const decimals = values.map((value) => decimalInteger(value, options.locale));
  if (decimals.some((value) => value === undefined)) {
    return floatingStandardDeviation(values, options);
  }
  const exact = decimals as Array<{ coefficient: bigint; scale: number }>;
  const scale = Math.max(...exact.map((value) => value.scale));
  if (scale > 100) {
    return floatingStandardDeviation(values, options);
  }
  const integers = exact.map((value) => value.coefficient * 10n ** BigInt(scale - value.scale));
  const count = BigInt(integers.length);
  const sum = integers.reduce((total, value) => total + value, 0n);
  const sumSquares = integers.reduce((total, value) => total + value * value, 0n);
  const numerator = count * sumSquares - sum * sum;
  const denominator = count * (count - 1n);
  const precision = 50;
  const scaledRoot = integerSquareRoot((numerator * 10n ** BigInt(precision * 2)) / denominator);
  return Number(bigIntDecimal(scaledRoot, precision + scale));
};

const floatingStandardDeviation = (
  values: readonly string[],
  options: Pick<TypedOptions, 'locale'>,
): number => {
  const numbers = values.map((value) => parseTypedNumber(value, options) as number);
  const mean = numbers.reduce((total, value) => total + value, 0) / numbers.length;
  const variance =
    numbers.reduce((total, value) => total + (value - mean) ** 2, 0) / (numbers.length - 1);
  return Math.sqrt(variance);
};

const decimalInteger = (
  value: string,
  locale: string | undefined,
): { coefficient: bigint; scale: number } | undefined => {
  const normalized = normalizeNumberText(value, locale);
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(
    normalized,
  ) as RegExpExecArray;
  const fractional = match[3] ?? match[4] ?? '';
  const exponent = Number(match[5] ?? '0');
  if (Math.abs(exponent) > 100) return undefined;
  let coefficient = BigInt(`${match[2] ?? '0'}${fractional}` || '0');
  if (match[1] === '-') coefficient = -coefficient;
  const scale = fractional.length - exponent;
  if (scale >= 0) return { coefficient, scale };
  return { coefficient: coefficient * 10n ** BigInt(-scale), scale: 0 };
};

const integerSquareRoot = (value: bigint): bigint => {
  if (value < 2n) return value;
  let current = 1n << BigInt(Math.ceil(value.toString(2).length / 2));
  for (;;) {
    const next = (current + value / current) >> 1n;
    if (next >= current) return current;
    current = next;
  }
};

const bigIntDecimal = (value: bigint, scale: number): string => {
  const digits = value.toString().padStart(scale + 1, '0');
  const split = digits.length - scale;
  return `${digits.slice(0, split)}.${digits.slice(split)}`;
};

/**
 * Selects scientific or expanded display text for decimal exponent tokens.
 *
 * @param {string} value - Source numeric token.
 * @param {string | undefined} locale - Locale used for normalization.
 * @returns {string | undefined} Scientific or expanded display text when applicable.
 */
export const decimalDisplayText = (
  value: string,
  locale: string | undefined,
): string | undefined => {
  const normalized = normalizeNumberText(value, locale);
  if (!/[eE]/.test(normalized)) {
    return undefined;
  }

  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))[eE]([+-]?\d+)$/.exec(
    normalized,
  ) as RegExpExecArray;

  const sign = match[1] === '-' ? '-' : '';
  const integer = match[2] ?? '0';
  const fractional = match[3] ?? match[4] ?? '';
  const exponent = Number(match[5]);
  const digits = `${integer}${fractional}`.replace(/^0+/, '') || '0';
  const decimalExponent = exponent - fractional.length;

  if (decimalExponent <= 0) {
    return expandTypedDecimalText(value, locale);
  }

  const adjustedExponent = digits.length + decimalExponent - 1;
  const mantissa = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
  return `${sign}${mantissa}E+${adjustedExponent}`;
};

const normalizeNumberText = (value: string, locale: string | undefined): string => {
  return normalizeTypedNumberText(value, locale);
};

/**
 * Formats a boolean using Python-compatible capitalization.
 *
 * @param {boolean} value - Boolean statistic.
 * @returns {'True' | 'False'} Display token.
 */
export const boolText = (value: boolean): 'True' | 'False' => {
  return value ? 'True' : 'False';
};

/**
 * Formats a statistic with configured fixed precision and trimmed trailing zeroes.
 *
 * @param {number | undefined} value - Numeric statistic.
 * @param {Pick<CsvstatArgs, 'decimalFormat'>} args - Optional decimal format.
 * @returns {string} Display text, or empty text when absent.
 */
export const numberText = (
  value: number | undefined,
  args?: Pick<CsvstatArgs, 'decimalFormat'>,
): string => {
  if (value === undefined) {
    return '';
  }
  if (Number.isInteger(value)) {
    return String(value);
  }
  const precision = decimalFormatPrecision(args?.decimalFormat ?? '%.3f');
  return trimFixedNumber(value.toFixed(precision));
};

/**
 * Formats an optional scalar number with Python-compatible absence spelling.
 *
 * @param {number | undefined} value - Numeric statistic.
 * @param {Pick<CsvstatArgs, 'decimalFormat'>} args - Optional decimal format.
 * @returns {string} Number text or None.
 */
export const scalarNumberText = (
  value: number | undefined,
  args?: Pick<CsvstatArgs, 'decimalFormat'>,
): string => {
  return value === undefined ? 'None' : numberText(value, args);
};

/**
 * Formats an optional aggregate for scalar output with Python-compatible absence spelling.
 *
 * @param {ColumnStat} stat - Owning column statistics.
 * @param {number | string | TimeDeltaStatValue | undefined} value - Mean, sum, or extrema to display.
 * @param {Pick<CsvstatArgs, 'decimalFormat'>} args - Optional decimal format.
 * @returns {string} Aggregate text or None.
 */
export const scalarAggregateText = (
  stat: ColumnStat,
  value: number | string | TimeDeltaStatValue | undefined,
  args?: Pick<CsvstatArgs, 'decimalFormat'>,
): string => {
  return value === undefined ? 'None' : statAggregateText(stat, value, args);
};

/**
 * Formats an optional aggregate for structured output.
 *
 * @param {ColumnStat} stat - Owning column statistics.
 * @param {number | string | TimeDeltaStatValue | undefined} value - Mean, sum, or extrema to display.
 * @param {Pick<CsvstatArgs, 'decimalFormat'>} args - Optional decimal format.
 * @returns {string} Aggregate text or empty text when absent.
 */
export const statAggregateText = (
  stat: ColumnStat,
  value: number | string | TimeDeltaStatValue | undefined,
  args?: Pick<CsvstatArgs, 'decimalFormat'>,
): string => {
  if (value === undefined) {
    return '';
  }
  if (stat.type === 'TimeDelta' && isTimeDeltaStatValue(value)) {
    return formatTimeDeltaMicroseconds(value.microseconds);
  }
  return statValueText(value as number | string, args);
};

/**
 * Converts an exact timedelta aggregate to floating-point seconds for JSON output.
 *
 * @param {number | string | TimeDeltaStatValue | undefined} value - Aggregate representation.
 * @returns {number} Seconds or numeric coercion of the supplied value.
 */
export const timeDeltaStatSeconds = (
  value: number | string | TimeDeltaStatValue | undefined,
): number => {
  return isTimeDeltaStatValue(value)
    ? timeDeltaMicrosecondsToSeconds(value.microseconds)
    : Number(value);
};

const statValueText = (
  value: number | string,
  args?: Pick<CsvstatArgs, 'decimalFormat'>,
): string => {
  if (typeof value === 'number') {
    return numberText(value, args);
  }
  return value;
};

const decimalFormatPrecision = (format: string): number => {
  return Number(/\.(\d+)f$/.exec(format)?.[1] ?? 3);
};

const trimFixedNumber = (value: string): string => {
  return value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
};

/**
 * Sums plain decimal tokens using scaled integers before one final numeric conversion.
 *
 * @param {readonly string[]} values - Source numeric tokens.
 * @param {Pick<TypedOptions, 'locale'>} options - Locale used for normalization.
 * @returns {number | undefined} Exact decimal sum, or undefined for unsupported notation.
 */
export const exactDecimalSum = (
  values: readonly string[],
  options: Pick<TypedOptions, 'locale'>,
): number | undefined => {
  let scale = 0;
  const parsed = values.map((value) => {
    const normalized = normalizeNumberText(value, options.locale);
    if (!/^[+-]?(?:\d+|\d*\.\d+)$/.test(normalized)) {
      return undefined;
    }
    const sign = normalized.startsWith('-') ? -1n : 1n;
    const unsigned = normalized.replace(/^[+-]/, '');
    const [integer = '0', fractional = ''] = unsigned.split('.');
    scale = Math.max(scale, fractional.length);
    return { sign, integer: integer || '0', fractional };
  });
  if (parsed.some((value) => value === undefined)) {
    return undefined;
  }

  let total = 0n;
  for (const value of parsed as Array<{ sign: bigint; integer: string; fractional: string }>) {
    const digits = `${value.integer}${value.fractional.padEnd(scale, '0')}`.replace(
      /^0+(?=\d)/,
      '',
    );
    total += value.sign * BigInt(digits);
  }
  if (total === 0n) {
    return 0;
  }

  const negative = total < 0n;
  const absolute = negative ? -total : total;
  const padded = absolute.toString().padStart(scale + 1, '0');
  const integer = scale === 0 ? padded : padded.slice(0, -scale);
  const fractional = scale === 0 ? '' : padded.slice(-scale).replace(/0+$/, '');
  return Number(`${negative ? '-' : ''}${integer}${fractional ? `.${fractional}` : ''}`);
};

/**
 * Wraps a number for csvstat's Python-compatible JSON serializer.
 *
 * @param {number} value - Numeric value.
 * @returns {RawJson} Raw JSON token wrapper.
 */
export const rawNumber = (value: number): RawJson => {
  return {
    __rawJson: jsonFloatText(value),
  };
};

/**
 * Converts datetime separators to their JSON form without changing dates.
 *
 * @param {string} value - Formatted temporal statistic.
 * @param {ColumnStat['type']} type - Public column type.
 * @returns {string} JSON-compatible temporal text.
 */
export const jsonDateStatValue = (value: string, type: ColumnStat['type']): string => {
  return type === 'DateTime' ? value.replace(' ', 'T') : value;
};

/**
 * Checks whether a value carries csvstat's raw-number representation.
 *
 * @param {unknown} value - Candidate JSON value.
 * @returns {value is RawJson} Whether raw token text is present.
 */
export const isRawJson = (value: unknown): value is RawJson => {
  return typeof value === 'object' && value !== null && '__rawJson' in value;
};

/**
 * Checks whether an aggregate retains exact timedelta microseconds.
 *
 * @param {unknown} value - Candidate aggregate value.
 * @returns {value is TimeDeltaStatValue} Whether the wrapper contains microseconds.
 */
export const isTimeDeltaStatValue = (value: unknown): value is TimeDeltaStatValue => {
  return typeof value === 'object' && value !== null && 'microseconds' in value;
};
