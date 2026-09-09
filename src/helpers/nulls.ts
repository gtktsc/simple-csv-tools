import type { NullOptions } from '@helpers/types/nulls';
import { stripWhitespace } from '@helpers/whitespace';

const DEFAULT_NULLS = new Set(['', 'na', 'n/a', 'none', 'null', '.']);

export type { NullOptions } from '@helpers/types/nulls';

/**
 * Test a cell against configured and default null tokens.
 *
 * @param {string} value - Raw cell text.
 * @param {NullOptions} options - Blank handling and explicit null-token overrides.
 * @returns {boolean} Whether inference should treat the value as null.
 */
export const isNullLike = (value: string, options: NullOptions = {}): boolean => {
  const normalized = stripWhitespace(value).toLowerCase();
  if (options.nullValues?.some((nullValue) => nullValue.toLowerCase() === normalized)) {
    return true;
  }

  if (options.blanks) {
    return false;
  }

  if (DEFAULT_NULLS.has(normalized)) {
    return true;
  }

  return false;
};
