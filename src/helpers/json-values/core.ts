import { jsonDecodeMessage } from '@helpers/json-values/errors';
import { createJsonNumber, isJsonNumber } from '@helpers/json-values/numbers';
import { parseOrderedJson } from '@helpers/json-values/ordered';
import { restoreJsonConstant, transformJson } from '@helpers/json-values/transform';
import type { JsonObject, JsonParseOptions } from '@helpers/json-values/types';

const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export type {
  JsonMarkers,
  JsonNumber,
  JsonObject,
  JsonParseOptions,
  TransformedJson,
} from '@helpers/json-values/types';

type JsonReviverContext = {
  source?: string;
};

/**
 * Parse JSON with non-finite constants and optional number-text and property-order preservation.
 *
 * @param {string} input - Original JSON source used for parsing and error locations.
 * @param {JsonParseOptions} options - Exact-number and object-order preservation controls.
 * @returns {unknown} Parsed JSON value, optionally containing maps and tagged numbers.
 * @throws {Error} With a JSONDecodeError-compatible message when syntax is invalid.
 */
export const parseJson = (input: string, options: JsonParseOptions = {}): unknown => {
  const transformed = transformJson(input);
  try {
    const parsed = JSON.parse(
      transformed.source,
      (_key: string, value: unknown, context?: JsonReviverContext): unknown => {
        const constant = restoreJsonConstant(value, transformed.markers);
        if (constant.matched) {
          return constant.value;
        }
        if (
          options.preserveNumberText &&
          typeof value === 'number' &&
          context?.source &&
          JSON_NUMBER.test(context.source)
        ) {
          return createJsonNumber(context.source, value);
        }
        return value;
      },
    ) as unknown;
    return options.preserveObjectOrder
      ? parseOrderedJson(
          transformed.source,
          transformed.markers,
          Boolean(options.preserveNumberText),
        )
      : parsed;
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    throw new Error(`JSONDecodeError: ${jsonDecodeMessage(input, transformed, error.message)}`, {
      cause: error,
    });
  }
};

/**
 * Narrow a parsed value to either an insertion-ordered map or plain JSON object.
 *
 * @param {unknown} value - Parsed value to inspect.
 * @returns {boolean} Whether keyed JSON access helpers can consume the value.
 */
export const isJsonObject = (value: unknown): value is JsonObject => {
  return (
    value instanceof Map ||
    (typeof value === 'object' && value !== null && !Array.isArray(value) && !isJsonNumber(value))
  );
};

/**
 * Read object entries while preserving map insertion order.
 *
 * @param {JsonObject} value - Map or plain object.
 * @returns {Array<[string, unknown]>} Key-value pairs in iteration order.
 */
export const jsonEntries = (value: JsonObject): Array<[string, unknown]> => {
  return value instanceof Map ? [...value.entries()] : Object.entries(value);
};

/**
 * Test own-key presence consistently for maps and plain objects.
 *
 * @param {JsonObject} value - Map or plain object.
 * @param {string} key - Property name to inspect.
 * @returns {boolean} Whether key exists without consulting an object prototype.
 */
export const jsonHas = (value: JsonObject, key: string): boolean => {
  return value instanceof Map ? value.has(key) : Object.hasOwn(value, key);
};

/**
 * Read a keyed value from either supported JSON object representation.
 *
 * @param {JsonObject} value - Map or plain object.
 * @param {string} key - Property name to read.
 * @returns {unknown} Stored value, or undefined when key is absent.
 */
export const jsonGet = (value: JsonObject, key: string): unknown => {
  return value instanceof Map ? value.get(key) : value[key];
};

export {
  createJsonNumber,
  isJsonNumber,
  jsonNumberText,
  jsonFloatText,
  JSON_NUMBER_PREFIX,
} from '@helpers/json-values/numbers';
