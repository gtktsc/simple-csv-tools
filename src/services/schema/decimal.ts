import type { ParsedDecimal } from '@csv-types/schema';

export type { ParsedDecimal } from '@csv-types/schema';

type DecimalParseOptions = {
  readonly locale?: string;
  readonly scale?: number;
  readonly enforcePrecision?: boolean;
};

type DecimalSymbols = {
  readonly decimal: string;
  readonly group: string;
  readonly primaryGroupSize: number;
  readonly secondaryGroupSize: number;
};

/**
 * Parses schema decimals exactly without IEEE-754 conversion and validates locale grouping.
 * Rejects fractional digits beyond a configured scale instead of rounding them.
 *
 * @param {string} input - Decimal text to parse.
 * @param {DecimalParseOptions} options - Locale, target scale, and precision policy.
 * @returns {ParsedDecimal} Exact coefficient, scale, and fixed canonical text.
 * @throws {Error} When syntax, grouping, scale, or decimal precision is invalid.
 */
export const parseSchemaDecimal = (
  input: string,
  options: DecimalParseOptions = {},
): ParsedDecimal => {
  if (options.scale !== undefined) validateScale(options.scale);
  const symbols = decimalSymbols(options.locale);
  const value = normalizeDecimalDigits(input.trim());
  if (value === '') throw new Error('decimal mantissa is empty');
  const signed = decimalSign(value);
  const exponential = decimalExponent(signed.value);
  const expanded = decimalMantissa(exponential.value, exponential.exponent, symbols);
  const targetScale = options.scale ?? expanded.scale;
  let coefficient = BigInt(expanded.digits);
  if (signed.negative && coefficient !== 0n) coefficient = -coefficient;
  if (expanded.scale > targetScale) {
    throw new Error(`decimal scale ${expanded.scale} exceeds schema scale ${targetScale}`);
  }
  coefficient *= powerOfTen(targetScale - expanded.scale);
  validateDecimalPrecision(coefficient, targetScale, options);
  return { coefficient, scale: targetScale, canonical: formatDecimal(coefficient, targetScale) };
};

const decimalSign = (value: string): { negative: boolean; value: string } => {
  const signed = value.startsWith('+') || value.startsWith('-');
  const unsigned = signed ? value.slice(1) : value;
  if (unsigned.startsWith('+') || unsigned.startsWith('-')) {
    throw new Error('decimal accepts one leading sign');
  }
  return { negative: value.startsWith('-'), value: unsigned };
};

const decimalExponent = (value: string): { exponent: number; value: string } => {
  const exponentIndex = value.search(/[eE]/);
  if (exponentIndex === -1) return { exponent: 0, value };
  if (value.slice(exponentIndex + 1).search(/[eE]/) !== -1) {
    throw new Error('decimal exponent is invalid');
  }
  const exponentText = value.slice(exponentIndex + 1);
  if (!/^[+-]?\d+$/.test(exponentText)) throw new Error('decimal exponent is invalid');
  const exponent = Number(exponentText);
  if (!Number.isSafeInteger(exponent)) throw new Error('decimal exponent is out of range');
  return { exponent, value: value.slice(0, exponentIndex) };
};

const decimalMantissa = (
  value: string,
  exponent: number,
  symbols: DecimalSymbols,
): { digits: string; scale: number } => {
  const decimalParts = value.split(symbols.decimal);
  if (decimalParts.length > 2) throw new Error('decimal contains multiple decimal separators');
  const integerText = decimalParts[0];
  const fractionText = decimalParts[1] ?? '';
  if (fractionText.includes(symbols.group)) {
    throw new Error('decimal grouping is not allowed after the decimal separator');
  }
  const integerDigits = ungroupInteger(integerText, symbols);
  if (integerDigits === '' && fractionText === '') throw new Error('decimal mantissa is invalid');
  if (!/^\d*$/.test(fractionText)) {
    if (/\s/u.test(fractionText)) throw new Error('decimal internal whitespace is forbidden');
    throw new Error('decimal mantissa is invalid');
  }

  let digits = `${integerDigits || '0'}${fractionText}`;
  let actualScale = fractionText.length - exponent;
  if (
    actualScale > 100_000 ||
    actualScale < -100_000 ||
    digits.length + Math.max(0, -actualScale) > 100_000
  ) {
    throw new Error('decimal exponent expands beyond the supported input size');
  }
  if (actualScale < 0) {
    digits += '0'.repeat(-actualScale);
    actualScale = 0;
  }
  return { digits, scale: actualScale };
};

const validateDecimalPrecision = (
  coefficient: bigint,
  targetScale: number,
  options: DecimalParseOptions,
): void => {
  if (options.enforcePrecision !== false && options.scale !== undefined) {
    const integerPart = formatDecimal(coefficient, targetScale).split('.')[0].replace('-', '');
    const integerDigitsCount = integerPart.replace(/^0+/, '').length;
    const maximum = 38 - targetScale;
    if (integerDigitsCount > maximum) {
      throw new Error(`decimal has ${integerDigitsCount} integer digits; maximum is ${maximum}`);
    }
  }
};

/**
 * Sums SQLite decimal inputs using aligned integer coefficients.
 *
 * REAL values are rejected to keep the aggregate exact; null values do not
 * participate and an all-null input produces null.
 *
 * @param {readonly (string | bigint | number | null)[]} values - SQLite aggregate inputs.
 * @param {number} fixedScale - Optional exact scale required for the result.
 * @returns {string | null} Exact fixed-point sum, or null without non-null inputs.
 * @throws {Error} When an input is REAL, invalid, or exceeds the result scale.
 */
export const decimalSum = (
  values: readonly (string | bigint | number | null)[],
  fixedScale?: number,
): string | null => {
  if (fixedScale !== undefined) validateScale(fixedScale);
  const parsed = values
    .filter((value): value is string | bigint | number => value !== null)
    .map(parseSqliteDecimal);
  if (parsed.length === 0) return null;
  const scale = fixedScale ?? Math.max(...parsed.map((value) => value.scale));
  let coefficient = 0n;
  for (const value of parsed) {
    if (value.scale > scale) throw new Error(`decimal scale ${value.scale} exceeds ${scale}`);
    coefficient += value.coefficient * powerOfTen(scale - value.scale);
  }
  return formatDecimal(coefficient, scale);
};

/**
 * Rounds an exact SQLite decimal using half-away-from-zero semantics.
 *
 * @param {string | bigint | number} value - Exact decimal text or integer coefficient.
 * @param {number} scale - Number of fractional digits in the result.
 * @returns {string} Fixed-point decimal with exactly the requested scale.
 * @throws {Error} When the value is REAL, invalid, or the scale is unsupported.
 */
export const decimalRound = (value: string | bigint | number, scale: number): string => {
  validateScale(scale);
  const parsed = parseSqliteDecimal(value);
  if (parsed.scale <= scale) {
    return formatDecimal(parsed.coefficient * powerOfTen(scale - parsed.scale), scale);
  }

  const divisor = powerOfTen(parsed.scale - scale);
  let rounded = parsed.coefficient / divisor;
  const remainder = parsed.coefficient % divisor;
  if (absolute(remainder) * 2n >= divisor) {
    rounded += parsed.coefficient < 0n ? -1n : 1n;
  }
  return formatDecimal(rounded, scale);
};

/**
 * Formats an integer coefficient as fixed-point decimal text.
 *
 * @param {bigint} coefficient - Signed integer containing all significant digits.
 * @param {number} scale - Number of trailing coefficient digits after the decimal point.
 * @returns {string} Canonical fixed-point text without a negative zero.
 * @throws {Error} When the scale is outside the supported range.
 */
export const formatDecimal = (coefficient: bigint, scale: number): string => {
  validateScale(scale);
  const negative = coefficient < 0n;
  const digits = absolute(coefficient)
    .toString()
    .padStart(scale + 1, '0');
  const unsigned = scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  return negative && coefficient !== 0n ? `-${unsigned}` : unsigned;
};

const parseSqliteDecimal = (value: string | bigint | number): ParsedDecimal => {
  if (typeof value === 'bigint') {
    return { coefficient: value, scale: 0, canonical: value.toString() };
  }
  if (typeof value === 'number') {
    throw new Error('decimal functions reject SQLite REAL values');
  }
  return parseSchemaDecimal(value, { enforcePrecision: false });
};

const ungroupInteger = (value: string, symbols: DecimalSymbols): string => {
  if (value === '') return '';
  if (!value.includes(symbols.group)) {
    if (!/^\d+$/.test(value)) {
      if (/\s/u.test(value)) throw new Error('decimal internal whitespace is forbidden');
      throw new Error('decimal mantissa is invalid');
    }
    return value;
  }

  const groups = value.split(symbols.group);
  if (groups.some((group) => !/^\d+$/.test(group))) {
    throw new Error('decimal grouping is invalid');
  }
  const last = groups.at(-1) as string;
  if (last.length !== symbols.primaryGroupSize) throw new Error('decimal grouping is invalid');
  const firstMaximum = symbols.secondaryGroupSize;
  const first = groups[0];
  if (first.length < 1 || first.length > firstMaximum)
    throw new Error('decimal grouping is invalid');
  for (const group of groups.slice(1, -1)) {
    if (group.length !== symbols.secondaryGroupSize) throw new Error('decimal grouping is invalid');
  }
  return groups.join('');
};

const decimalSymbols = (locale: string | undefined): DecimalSymbols => {
  if (locale === undefined) {
    return { decimal: '.', group: ',', primaryGroupSize: 3, secondaryGroupSize: 3 };
  }
  const normalizedLocale = locale.replaceAll('_', '-');
  let parts: Intl.NumberFormatPart[];
  try {
    parts = new Intl.NumberFormat(normalizedLocale, { useGrouping: true }).formatToParts(
      123_456_789_012_345.6,
    );
  } catch (error) {
    throw new Error(`invalid decimal locale: ${locale}`, { cause: error });
  }
  const decimal = parts.find(({ type }) => type === 'decimal')?.value as string;
  const group = parts.find(({ type }) => type === 'group')?.value;
  if (!group) return { decimal, group: '\u0000', primaryGroupSize: 3, secondaryGroupSize: 3 };
  const integerGroups = parts
    .filter(({ type }) => type === 'integer')
    .map(({ value }) => normalizeDecimalDigits(value).length);
  const primaryGroupSize = integerGroups.at(-1) as number;
  const secondaryGroupSize = integerGroups.at(-2) as number;
  return { decimal, group, primaryGroupSize, secondaryGroupSize };
};

const normalizeDecimalDigits = (value: string): string =>
  Array.from(value)
    .map((character) => {
      if (!/\p{Decimal_Number}/u.test(character)) return character;
      const codePoint = character.codePointAt(0) as number;
      let zero = codePoint;
      for (let offset = 1; offset <= 9; offset += 1) {
        const candidate = String.fromCodePoint(codePoint - offset);
        if (!/\p{Decimal_Number}/u.test(candidate)) break;
        zero = codePoint - offset;
      }
      return String(codePoint - zero);
    })
    .join('');

const validateScale = (scale: number): void => {
  if (!Number.isInteger(scale) || scale < 0 || scale > 38) {
    throw new Error('decimal scale must be an integer in 0..38');
  }
};

const powerOfTen = (exponent: number): bigint => 10n ** BigInt(exponent);
const absolute = (value: bigint): bigint => (value < 0n ? -value : value);
