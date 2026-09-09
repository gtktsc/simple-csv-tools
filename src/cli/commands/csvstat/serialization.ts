import { isRawJson } from '@cli/commands/csvstat/numbers';
import type { JsonValue, RawJson } from '@csv-types/csvstat';

/**
 * Serializes csvstat JSON while emitting raw numeric tokens without precision rewriting.
 *
 * @param {JsonValue} value - Statistics value to serialize.
 * @param {number} indent - Optional spaces per nesting level.
 * @param {number} level - Current recursive nesting level.
 * @returns {string} Python-compatible JSON text.
 */
export const jsonStringify = (value: JsonValue, indent?: number, level = 0): string => {
  if (isRawJson(value)) {
    return value.__rawJson;
  }
  if (
    value === null ||
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    typeof value === 'string'
  ) {
    return JSON.stringify(value);
  }
  if (indent !== undefined) {
    return jsonPrettyStringify(value, Math.max(0, indent), level);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => jsonStringify(item)).join(', ')}]`;
  }
  return `{${Object.entries(value)
    .map(([key, child]) => `${JSON.stringify(key)}: ${jsonStringify(child)}`)
    .join(', ')}}`;
};

const jsonPrettyStringify = (
  value: Exclude<JsonValue, RawJson | null | number | boolean | string>,
  indent: number,
  level: number,
): string => {
  const currentPadding = ' '.repeat(indent * level);
  const childPadding = ' '.repeat(indent * (level + 1));

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '[]';
    }
    return `[\n${value
      .map((item) => `${childPadding}${jsonStringify(item, indent, level + 1)}`)
      .join(',\n')}\n${currentPadding}]`;
  }

  const entries = Object.entries(value);
  return `{\n${entries
    .map(
      ([key, child]) =>
        `${childPadding}${JSON.stringify(key)}: ${jsonStringify(child, indent, level + 1)}`,
    )
    .join(',\n')}\n${currentPadding}}`;
};
