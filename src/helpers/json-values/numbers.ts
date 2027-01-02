import type { JsonNumber } from '@helpers/json-values/types';

/** Matches a valid JSON number at the start of a larger parser buffer. */
export const JSON_NUMBER_PREFIX = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

const jsonNumbers = new WeakSet();

/**
 * Identify numbers carrying their exact source representation.
 *
 * @param {unknown} value - Parsed value to inspect.
 * @returns {boolean} Whether value was created by exact-number parsing.
 */
export const isJsonNumber = (value: unknown): value is JsonNumber => {
  return typeof value === 'object' && value !== null && jsonNumbers.has(value);
};

/**
 * Recover normalized JSON text from a tagged number without losing large integer digits.
 *
 * @param {JsonNumber} value - Tagged numeric value and original token.
 * @returns {string} Preserved integer digits or normalized float text.
 */
export const jsonNumberText = (value: JsonNumber): string => {
  if (!/[.eE]/.test(value.__jsonNumber)) {
    return value.__jsonNumber === '-0' ? '0' : value.__jsonNumber;
  }
  return jsonFloatText(value.value);
};

/**
 * Format a JavaScript number using JSON-compatible float spelling.
 *
 * JSON has no token for NaN and infinity, so they become null.
 *
 * @param {number} value - Numeric value to serialize.
 * @returns {string} Decimal, normalized exponential representation, or `null`.
 */
export const jsonFloatText = (value: number): string => {
  if (!Number.isFinite(value)) return 'null';
  const absolute = Math.abs(value);
  if (Object.is(value, -0)) {
    return '-0.0';
  }
  if (Number.isInteger(value)) {
    return absolute >= 1e16 ? jsonExponential(value) : `${value}.0`;
  }
  return absolute !== 0 && (absolute < 1e-4 || absolute >= 1e16)
    ? jsonExponential(value)
    : String(value);
};

/**
 * Tag a parsed number with its exact source token for later lossless serialization.
 *
 * @param {string} text - Original JSON numeric token.
 * @param {number} value - JavaScript numeric approximation used for calculations.
 * @returns {JsonNumber} Identity-tracked tagged number.
 */
export const createJsonNumber = (text: string, value: number): JsonNumber => {
  const number = { __jsonNumber: text, value };
  jsonNumbers.add(number);
  return number;
};

const jsonExponential = (value: number): string => {
  return value.toExponential().replace(/e([+-])(\d)$/, 'e$10$2');
};
