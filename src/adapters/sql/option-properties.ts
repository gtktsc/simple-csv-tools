import { readStringToken } from '@adapters/sql/option-strings';
import type { SqlOptionValue } from '@csv-types/sql';

/**
 * Splits an expression only at delimiters outside strings and nested containers.
 *
 * @param {string} value - Expression source to partition.
 * @param {string} delimiter - Single syntax delimiter used at depth zero.
 * @returns {string[]} Trimmed source segments, including an empty trailing segment.
 */
export const splitTopLevel = (value: string, delimiter: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < value.length; ) {
    const stringToken = readStringToken(value, index);
    if (stringToken) {
      index = stringToken.end;
      continue;
    }
    const char = value[index];
    if ('([{'.includes(char)) {
      depth += 1;
    } else if (')]}'.includes(char)) {
      depth -= 1;
    } else if (char === delimiter && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
    index += 1;
  }
  parts.push(value.slice(start).trim());
  return parts;
};

/**
 * Splits at the first top-level delimiter while preserving later delimiters in the tail.
 *
 * @param {string} value - Expression source to partition.
 * @param {string} delimiter - Single syntax delimiter used at depth zero.
 * @returns {[string, string | undefined]} Head and optional remaining source.
 */
export const splitFirstTopLevel = (
  value: string,
  delimiter: string,
): [string, string | undefined] => {
  const parts = splitTopLevel(value, delimiter);
  return parts.length < 2 ? [value, undefined] : [parts[0], parts.slice(1).join(delimiter)];
};

/**
 * Narrows a parsed option value to a non-array property record.
 *
 * @param {SqlOptionValue} value - Parsed SQL option value.
 * @returns {boolean} Whether string-keyed property access is valid.
 */
export const isSqlOptionRecord = (
  value: SqlOptionValue,
): value is Record<string, SqlOptionValue> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
};

/**
 * Defines an enumerable own option property without invoking prototype setters.
 *
 * This preserves Python dictionary keys such as `__proto__` as ordinary data.
 *
 * @param {Record<string, SqlOptionValue>} object - Target option dictionary.
 * @param {string} key - Exact own-property key.
 * @param {SqlOptionValue} value - Parsed child value.
 * @returns {void}
 */
export const defineSqlOptionProperty = (
  object: Record<string, SqlOptionValue>,
  key: string,
  value: SqlOptionValue,
): void => {
  Object.defineProperty(object, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
};

/**
 * Converts a Python-literal dictionary key to deterministic JavaScript property text.
 *
 * @param {SqlOptionValue} value - Parsed scalar or container key.
 * @returns {string} Stable property name, including bigint-safe container encoding.
 */
export const sqlOptionPropertyKey = (value: SqlOptionValue): string => {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'bigint' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  return JSON.stringify(value, (_key, child: unknown) =>
    typeof child === 'bigint' ? `${child}n` : child,
  );
};
