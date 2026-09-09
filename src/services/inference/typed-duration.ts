import { replaceWhitespace, stripWhitespace } from '@helpers/whitespace';
import type { ParsedTimeDeltaSeconds, TimeDeltaPart } from '@services/inference/types';

import { translateUnicodeDecimalDigits } from './typed-numbers.js';

export type { ParsedTimeDeltaSeconds, TimeDeltaPart } from '@services/inference/types';

/** Exact conversion factor used between duration seconds and microseconds. */
export const TIME_DELTA_MICROSECONDS_PER_SECOND = 1_000_000n;

/** Exact conversion factor used between duration days and microseconds. */
export const TIME_DELTA_MICROSECONDS_PER_DAY = 86_400n * TIME_DELTA_MICROSECONDS_PER_SECOND;

/** Largest absolute day count supported by Python-compatible timedelta formatting. */
export const TIME_DELTA_MAX_DAYS = 999_999_999n;

/** Smallest signed 32-bit day count accepted before timedelta-specific validation. */
export const C_INT_MIN = -2_147_483_648n;

/** Largest signed 32-bit day count accepted before timedelta-specific validation. */
export const C_INT_MAX = 2_147_483_647n;

/**
 * Parse supported duration text and return seconds for numeric consumers.
 *
 * @param {string} value - Candidate unit sequence or clock-form duration.
 * @returns {number | undefined} Signed seconds, or undefined when syntax is unmatched.
 */
export const parseTimeDeltaSeconds = (value: string): number | undefined => {
  const microseconds = parseTimeDeltaMicroseconds(value);
  return microseconds === undefined ? undefined : timeDeltaMicrosecondsToSeconds(microseconds);
};

/**
 * Convert exact microseconds to fractional seconds.
 *
 * @param {bigint} microseconds - Signed exact duration.
 * @returns {number} Seconds including fractional microseconds.
 */
export const timeDeltaMicrosecondsToSeconds = (microseconds: bigint): number => {
  const wholeSeconds = microseconds / TIME_DELTA_MICROSECONDS_PER_SECOND;
  const remainder = microseconds % TIME_DELTA_MICROSECONDS_PER_SECOND;
  return Number(wholeSeconds) + Number(remainder) / Number(TIME_DELTA_MICROSECONDS_PER_SECOND);
};

/**
 * Parse supported duration text to exact microseconds and enforce Python bounds.
 *
 * @param {string} value - Candidate unit sequence or clock-form duration.
 * @returns {bigint | undefined} Signed microseconds, or undefined when syntax is unmatched.
 * @throws {Error} When parsed duration exceeds supported bounds.
 */
export const parseTimeDeltaMicroseconds = (value: string): bigint | undefined => {
  const parsed = parseTimeDeltaValue(value);
  if (parsed === undefined) {
    return undefined;
  }
  const microseconds =
    parsed.kind === 'integer'
      ? parsed.value * TIME_DELTA_MICROSECONDS_PER_SECOND
      : timeDeltaFloatMicroseconds(parsed.value);
  validateTimeDeltaMicroseconds(microseconds);
  return microseconds;
};

/**
 * Parse supported duration syntax while retaining integer versus fractional arithmetic.
 *
 * @param {string} value - Candidate duration token.
 * @returns {ParsedTimeDeltaSeconds | undefined} Parsed seconds and arithmetic kind.
 */
export const parseTimeDeltaValue = (value: string): ParsedTimeDeltaSeconds | undefined => {
  const stripped = stripWhitespace(value);
  if (stripped.includes('\n') || stripped.includes('\uFEFF')) {
    return undefined;
  }
  const normalizedWhitespace = replaceWhitespace(stripped, ' ');
  const signed = /^ *([+|-])? *(.*?) *$/.exec(normalizedWhitespace);
  if (!signed || !signed[2]) {
    return undefined;
  }
  const sign = signed[1] === '-' ? -1 : 1;
  const source = signed[2];

  const unitSequence =
    /^(?:([\p{Decimal_Number}.]+)\s*(?:w|wks?|weeks?)\s*(?:[,/]\s*)?)?\s*(?:([\p{Decimal_Number}.]+)\s*(?:d|dys?|days?)\s*(?:[,/]\s*)?)?\s*(?:([\p{Decimal_Number}.]+)\s*(?:h|hrs?|hours?)\s*(?:[,/]\s*)?)?\s*(?:([\p{Decimal_Number}.]+)\s*(?:m|mins?|minutes?)\s*(?:[,/]\s*)?)?\s*(?:([\p{Decimal_Number}.]+)\s*(?:s|secs?|seconds?))?$/iu.exec(
      source,
    );
  if (unitSequence && unitSequence.slice(1).some((amount) => amount !== undefined)) {
    return interpretTimeDeltaParts(sign, [
      { amount: unitSequence[1], multiplier: 604800 },
      { amount: unitSequence[2], multiplier: 86400 },
      { amount: unitSequence[3], multiplier: 3600 },
      { amount: unitSequence[4], multiplier: 60 },
      { amount: unitSequence[5], multiplier: 1 },
    ]);
  }

  const dayClock =
    /^(\p{Decimal_Number}+):(\p{Decimal_Number}{2}):(\p{Decimal_Number}{2}):(\p{Decimal_Number}{2}(?:\.\p{Decimal_Number}+)?)$/u.exec(
      source,
    );
  if (dayClock) {
    return interpretTimeDeltaParts(sign, [
      { amount: undefined, multiplier: 604800 },
      { amount: dayClock[1], multiplier: 86400 },
      { amount: dayClock[2], multiplier: 3600 },
      { amount: dayClock[3], multiplier: 60 },
      { amount: dayClock[4], multiplier: 1 },
    ]);
  }
  const uptimeClock =
    /^(?:([\p{Decimal_Number}.]+)\s*(?:w|wks?|weeks?)\s*(?:[,/]\s*)?)?\s*(?:([\p{Decimal_Number}.]+)\s*(?:d|dys?|days?)\s*(?:[,/]\s*)?)?\s*(\p{Decimal_Number}+):(\p{Decimal_Number}{2}):(\p{Decimal_Number}{2}(?:\.\p{Decimal_Number}+)?)$/iu.exec(
      source,
    );
  if (uptimeClock) {
    return interpretTimeDeltaParts(sign, [
      { amount: uptimeClock[1], multiplier: 604800 },
      { amount: uptimeClock[2], multiplier: 86400 },
      { amount: uptimeClock[3], multiplier: 3600 },
      { amount: uptimeClock[4], multiplier: 60 },
      { amount: uptimeClock[5], multiplier: 1 },
    ]);
  }
  const minuteClock =
    /^(\p{Decimal_Number}{1,2}):(\p{Decimal_Number}{2}(?:\.\p{Decimal_Number}+)?)$/u.exec(source);
  if (minuteClock) {
    return interpretTimeDeltaParts(sign, [
      { amount: undefined, multiplier: 604800 },
      { amount: undefined, multiplier: 86400 },
      { amount: undefined, multiplier: 3600 },
      { amount: minuteClock[1], multiplier: 60 },
      { amount: minuteClock[2], multiplier: 1 },
    ]);
  }
  const secondClock = /^:(\p{Decimal_Number}{2}(?:\.\p{Decimal_Number}+)?)$/u.exec(source);
  if (secondClock) {
    return interpretTimeDeltaParts(sign, [
      { amount: undefined, multiplier: 604800 },
      { amount: undefined, multiplier: 86400 },
      { amount: undefined, multiplier: 3600 },
      { amount: undefined, multiplier: 60 },
      { amount: secondClock[1], multiplier: 1 },
    ]);
  }

  return undefined;
};

/**
 * Test whether duration syntax parses and stays within supported bounds.
 *
 * @param {string} value - Candidate duration token.
 * @returns {boolean} Whether token is a valid bounded duration.
 */
export const isTimeDeltaToken = (value: string): boolean => {
  return parseTimeDeltaMicroseconds(value) !== undefined;
};

/**
 * Combine signed unit parts while selecting exact integer or fractional arithmetic.
 *
 * @param {number} sign - Overall positive or negative direction.
 * @param {readonly TimeDeltaPart[]} parts - Week through second quantities and multipliers.
 * @returns {ParsedTimeDeltaSeconds} Combined seconds retaining exactness when possible.
 */
export const interpretTimeDeltaParts = (
  sign: number,
  parts: readonly TimeDeltaPart[],
): ParsedTimeDeltaSeconds => {
  const present = parts.filter(
    (part): part is TimeDeltaPart & { amount: string } => part.amount !== undefined,
  );
  if (present.every((part) => isDigitToken(part.amount))) {
    const seconds = present.reduce(
      (total, part) => total + parseTimeDeltaInteger(part.amount) * BigInt(part.multiplier),
      0n,
    );
    return { kind: 'integer', value: BigInt(sign) * seconds };
  }

  const seconds = parts.at(-1)?.amount;
  if (seconds === undefined || isDigitToken(seconds)) {
    const nonSecondTotal = present.reduce(
      (total, part) =>
        part.multiplier === 1 ? total : total + parseTimeDeltaFloat(part.amount) * part.multiplier,
      0,
    );
    const wholeSeconds = integerFromFloat(nonSecondTotal);
    return {
      kind: 'integer',
      value:
        BigInt(sign) * wholeSeconds + (seconds === undefined ? 0n : parseTimeDeltaInteger(seconds)),
    };
  }

  return {
    kind: 'float',
    value:
      sign *
      present.reduce(
        (total, part) => total + parseTimeDeltaFloat(part.amount) * part.multiplier,
        0,
      ),
  };
};

/**
 * Test whether token contains only Unicode decimal digits.
 *
 * @param {string} value - Candidate quantity token.
 * @returns {boolean} Whether bigint conversion is safe.
 */
export const isDigitToken = (value: string): boolean => {
  return /^\p{Decimal_Number}+$/u.test(value);
};

/**
 * Parse a Unicode decimal integer quantity without precision loss.
 *
 * @param {string} value - Digit-only token.
 * @returns {bigint} Exact integer value.
 */
export const parseTimeDeltaInteger = (value: string): bigint => {
  return BigInt(translateUnicodeDecimalDigits(value));
};

/**
 * Parse a Unicode decimal fractional quantity with a value-specific error.
 *
 * @param {string} value - Candidate numeric token.
 * @returns {number} Parsed JavaScript number.
 * @throws {Error} When Number conversion produces NaN.
 */
export const parseTimeDeltaFloat = (value: string): number => {
  const parsed = Number(translateUnicodeDecimalDigits(value));
  if (Number.isNaN(parsed)) {
    throw new Error(`ValueError: could not convert string to float: '${value}'`);
  }
  return parsed;
};

/**
 * Truncate a finite float toward zero for exact integer duration arithmetic.
 *
 * @param {number} value - Finite numeric value.
 * @returns {bigint} Truncated integer.
 * @throws {Error} When value is infinite or NaN.
 */
export const integerFromFloat = (value: number): bigint => {
  if (!Number.isFinite(value)) {
    throw new Error('OverflowError: cannot convert float infinity to integer');
  }
  return BigInt(Math.trunc(value));
};

/**
 * Convert fractional seconds to microseconds using half-even rounding.
 *
 * @param {number} value - Signed finite seconds.
 * @returns {bigint} Rounded exact microseconds.
 * @throws {Error} When value is infinite or NaN.
 */
export const timeDeltaFloatMicroseconds = (value: number): bigint => {
  if (!Number.isFinite(value)) {
    throw new Error('OverflowError: cannot convert float infinity to integer');
  }
  const wholeSeconds = Math.trunc(value);
  const fractionalMicroseconds = roundHalfEven(
    (value - wholeSeconds) * Number(TIME_DELTA_MICROSECONDS_PER_SECOND),
  );
  return BigInt(wholeSeconds) * TIME_DELTA_MICROSECONDS_PER_SECOND + BigInt(fractionalMicroseconds);
};

/**
 * Enforce signed C-int and Python timedelta day bounds.
 *
 * @param {bigint} microseconds - Signed exact duration.
 * @returns {void}
 * @throws {Error} When day magnitude exceeds either compatibility limit.
 */
export const validateTimeDeltaMicroseconds = (microseconds: bigint): void => {
  const days = floorDivideBigInt(microseconds, TIME_DELTA_MICROSECONDS_PER_DAY);
  if (days < C_INT_MIN || days > C_INT_MAX) {
    throw new Error('OverflowError: integer too large to convert to C int');
  }
  if (days < -TIME_DELTA_MAX_DAYS || days > TIME_DELTA_MAX_DAYS) {
    throw new Error(`OverflowError: days=${days}; must have magnitude <= 999999999`);
  }
};

/**
 * Format fractional seconds as Python-compatible timedelta text.
 *
 * @param {number} value - Signed finite seconds.
 * @returns {string} Normalized day and clock representation.
 */
export const formatTimeDeltaSeconds = (value: number): string => {
  return formatTimeDeltaMicroseconds(timeDeltaFloatMicroseconds(value));
};

/**
 * Format exact microseconds as normalized Python-compatible timedelta text.
 *
 * @param {bigint} totalMicroseconds - Signed bounded duration.
 * @returns {string} Day, clock, and optional six-digit fractional representation.
 * @throws {Error} When duration exceeds compatibility bounds.
 */
export const formatTimeDeltaMicroseconds = (totalMicroseconds: bigint): string => {
  validateTimeDeltaMicroseconds(totalMicroseconds);
  const days = floorDivideBigInt(totalMicroseconds, TIME_DELTA_MICROSECONDS_PER_DAY);
  let remaining = totalMicroseconds - days * TIME_DELTA_MICROSECONDS_PER_DAY;
  const hours = remaining / (3600n * TIME_DELTA_MICROSECONDS_PER_SECOND);
  remaining -= hours * 3600n * TIME_DELTA_MICROSECONDS_PER_SECOND;
  const minutes = remaining / (60n * TIME_DELTA_MICROSECONDS_PER_SECOND);
  remaining -= minutes * 60n * TIME_DELTA_MICROSECONDS_PER_SECOND;
  const seconds = remaining / TIME_DELTA_MICROSECONDS_PER_SECOND;
  const microseconds = remaining - seconds * TIME_DELTA_MICROSECONDS_PER_SECOND;
  const secondText =
    microseconds === 0n
      ? String(seconds).padStart(2, '0')
      : `${String(seconds).padStart(2, '0')}.${String(microseconds).padStart(6, '0')}`;
  const clock = `${hours}:${String(minutes).padStart(2, '0')}:${secondText}`;
  if (days === 0n) {
    return clock;
  }
  return `${days} day${days === 1n || days === -1n ? '' : 's'}, ${clock}`;
};

/**
 * Divide bigints toward negative infinity rather than toward zero.
 *
 * @param {bigint} dividend - Signed numerator.
 * @param {bigint} divisor - Nonzero denominator.
 * @returns {bigint} Mathematical floor quotient.
 */
export const floorDivideBigInt = (dividend: bigint, divisor: bigint): bigint => {
  const quotient = dividend / divisor;
  return dividend < 0n && dividend % divisor !== 0n ? quotient - 1n : quotient;
};

/**
 * Round a number to nearest integer with ties resolved to even.
 *
 * @param {number} value - Numeric value to round.
 * @returns {number} Half-even integer result.
 */
export const roundHalfEven = (value: number): number => {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) {
    return lower;
  }
  if (fraction > 0.5) {
    return lower + 1;
  }
  return lower % 2 === 0 ? lower : lower + 1;
};
