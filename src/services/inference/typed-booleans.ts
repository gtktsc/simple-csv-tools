import type { NullOptions } from '@helpers/nulls';
import { isNullLike } from '@helpers/nulls';
import { stripWhitespace } from '@helpers/whitespace';

/** Case-insensitive tokens inferred as true after whitespace normalization. */
export const TYPED_TRUE_VALUES = new Set(['yes', 'y', 'true', 't', '1']);

/** Case-insensitive tokens inferred as false after whitespace normalization. */
export const TYPED_FALSE_VALUES = new Set(['no', 'n', 'false', 'f', '0']);

/**
 * Test whether a token resolves to boolean or configured null rather than invalid text.
 *
 * @param {string} value - Raw cell text.
 * @param {NullOptions} options - Null-token and blank handling.
 * @returns {boolean} Whether boolean inference accepts token.
 */
export const isBooleanToken = (value: string, options: NullOptions): boolean => {
  return parseTypedBoolean(value, options) !== undefined;
};

/**
 * Parse normalized boolean tokens and configured null values.
 *
 * @param {string} value - Raw cell text.
 * @param {NullOptions} options - Null-token and blank handling.
 * @returns {boolean | null | undefined} Parsed value, or undefined when token is not boolean-like.
 */
export const parseTypedBoolean = (
  value: string,
  options: NullOptions = {},
): boolean | null | undefined => {
  const normalized = stripWhitespace(value.replaceAll(',', '')).toLowerCase();
  if (isNullLike(normalized, options)) {
    return null;
  }
  if (TYPED_TRUE_VALUES.has(normalized)) {
    return true;
  }
  if (TYPED_FALSE_VALUES.has(normalized)) {
    return false;
  }
  return undefined;
};
