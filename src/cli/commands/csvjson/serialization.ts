import {
  GEOJSON_TIMEDELTA_MARKER,
  isGeoJsonTimeDelta,
  isOrderedJsonObject,
  isRawJson,
  rawJson,
} from '@cli/commands/csvjson/values';
import type { CsvjsonValue, GeoJsonTimeDelta, RawJson } from '@csv-types/csvjson';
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

type GeoJsonSerialization =
  | { kind: 'success'; text: string }
  | { kind: 'error'; partial: string; message: string };

/**
 * Serializes GeoJSON and reports the precise valid prefix before a timedelta failure.
 *
 * @param {unknown} value - GeoJSON-compatible structure to serialize.
 * @param {number | undefined} indent - Optional spaces per nesting level.
 * @returns {GeoJsonSerialization} Complete text or partial text with a compatibility error.
 */
export const serializeGeoJson = (
  value: unknown,
  indent: number | undefined,
): GeoJsonSerialization => {
  const text = jsonStringify(value, indent);
  const timeDelta = firstGeoJsonTimeDelta(value);
  if (timeDelta === undefined) {
    return { kind: 'success', text };
  }
  return {
    kind: 'error',
    partial: text.slice(0, text.indexOf(GEOJSON_TIMEDELTA_MARKER)),
    message: `TypeError: ${timeDelta.__simpleCsvToolsGeoJsonTimeDelta} is not JSON serializable`,
  };
};

const firstGeoJsonTimeDelta = (value: unknown): GeoJsonTimeDelta | undefined => {
  if (isGeoJsonTimeDelta(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    for (const child of value) {
      const found = firstGeoJsonTimeDelta(child);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  if (isJsonObject(value)) {
    for (const [, child] of jsonEntries(value)) {
      const found = firstGeoJsonTimeDelta(child);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

/**
 * Serializes JSON and trusted lossless wrappers with optional indentation.
 *
 * Non-finite numbers remain bare tokens to reproduce Python encoder failure output.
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
    return Number.isFinite(value) ? JSON.stringify(value) : String(value);
  }

  if (isRawJson(value)) {
    return value.__simpleCsvToolsRawJson;
  }

  if (isJsonNumber(value)) {
    return jsonNumberText(value);
  }

  if (isGeoJsonTimeDelta(value)) {
    return GEOJSON_TIMEDELTA_MARKER;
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
    return Number.isFinite(value) ? JSON.stringify(value) : String(value);
  }

  if (isRawJson(value)) {
    return value.__simpleCsvToolsRawJson;
  }

  if (isJsonNumber(value)) {
    return jsonNumberText(value);
  }

  if (isGeoJsonTimeDelta(value)) {
    return GEOJSON_TIMEDELTA_MARKER;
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
