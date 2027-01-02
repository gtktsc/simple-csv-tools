import { isOrderedJsonObject, isRawJson, rawJson } from '@cli/commands/csvjson/values';
import type { CsvjsonValue, RawJson } from '@csv-types/csvjson';
import {
  isJsonNumber,
  isJsonObject,
  jsonEntries,
  jsonFloatText,
  jsonNumberText,
} from '@helpers/json-values';

/**
 * Converts a CSV-derived value to its public primitive representation.
 *
 * @param {CsvjsonValue | undefined} value - Converted cell or missing value.
 * @returns {string | number | boolean | null} JSON-safe primitive used by GeoJSON.
 */
export const csvjsonPrimitive = (
  value: CsvjsonValue | undefined,
): string | number | boolean | null => {
  if (value === undefined || value === null) {
    return null;
  }
  if (isRawJson(value)) {
    return value.keyString;
  }
  return value;
};

/**
 * Wraps a number as a formatted floating-point JSON token.
 *
 * @param {number} value - Numeric value to format.
 * @returns {RawJson} Branded token used verbatim by the serializer.
 */
export const jsonFloat = (value: number): RawJson => {
  const text = jsonFloatText(value);
  return rawJson(text, text);
};

/**
 * Serializes JSON and trusted lossless wrappers with optional indentation.
 *
 * NaN and infinity become null, because JSON has no token for them.
 *
 * @param {unknown} value - Value to serialize.
 * @param {number} indent - Optional spaces per nesting level.
 * @returns {string} Serialized representation.
 */
export const jsonStringify = (value: unknown, indent?: number): string => {
  if (indent !== undefined) {
    return jsonStringifyIndented(value, indent, 0);
  }

  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    return JSON.stringify(value);
  }

  if (isRawJson(value)) {
    return value.__simpleCsvToolsRawJson;
  }

  if (isJsonNumber(value)) {
    return jsonNumberText(value);
  }

  if (isOrderedJsonObject(value)) {
    return `{${value.__simpleCsvToolsOrderedObject
      .map(([key, child]) => `${JSON.stringify(key)}: ${jsonStringify(child)}`)
      .join(', ')}}`;
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => jsonStringify(item)).join(', ')}]`;
  }

  if (isJsonObject(value)) {
    return `{${jsonEntries(value)
      .map(([key, child]) => `${JSON.stringify(key)}: ${jsonStringify(child)}`)
      .join(', ')}}`;
  }

  return 'null';
};

const jsonStringifyIndented = (value: unknown, indent: number, level: number): string => {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    return JSON.stringify(value);
  }

  if (isRawJson(value)) {
    return value.__simpleCsvToolsRawJson;
  }

  if (isJsonNumber(value)) {
    return jsonNumberText(value);
  }

  const indentWidth = Math.max(0, indent);
  const currentIndent = ' '.repeat(indentWidth * level);
  const nextIndent = ' '.repeat(indentWidth * (level + 1));

  if (isOrderedJsonObject(value)) {
    const entries = value.__simpleCsvToolsOrderedObject;
    if (entries.length === 0) {
      return '{}';
    }
    return `{\n${entries
      .map(
        ([key, child]) =>
          `${nextIndent}${JSON.stringify(key)}: ${jsonStringifyIndented(child, indent, level + 1)}`,
      )
      .join(',\n')}\n${currentIndent}}`;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return '[]';
    }
    return `[\n${value.map((item) => `${nextIndent}${jsonStringifyIndented(item, indent, level + 1)}`).join(',\n')}\n${currentIndent}]`;
  }

  if (isJsonObject(value)) {
    const entries = jsonEntries(value);
    if (entries.length === 0) {
      return '{}';
    }
    return `{\n${entries
      .map(
        ([key, child]) =>
          `${nextIndent}${JSON.stringify(key)}: ${jsonStringifyIndented(child, indent, level + 1)}`,
      )
      .join(',\n')}\n${currentIndent}}`;
  }

  return 'null';
};
