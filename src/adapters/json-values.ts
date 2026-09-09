import { isJsonNumber, isJsonObject, jsonEntries, jsonNumberText } from '@helpers/json-values';
import { stringRepr } from '@helpers/value-repr';

/**
 * Converts a JSON-like value to CSV field text.
 *
 * Exact JSON numbers retain their source spelling, nested values use Python
 * representation syntax, and null-like values become empty fields.
 *
 * @param {unknown} value - Scalar or nested JSON-compatible value.
 * @returns {string} Serialized CSV field text.
 */
export const csvCellText = (value: unknown): string => {
  if (isJsonNumber(value)) {
    return jsonNumberCellText(value);
  }
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 'True' : 'False';
  }
  if (typeof value === 'number') {
    return numericCellText(value);
  }
  if (Array.isArray(value) || isJsonObject(value)) {
    return valueRepr(value);
  }
  return defaultJsonValueText(value);
};

const jsonNumberCellText = (value: { __jsonNumber: string; value: number }): string => {
  if (!/[.eE]/.test(value.__jsonNumber)) {
    return value.__jsonNumber === '-0' ? '0' : value.__jsonNumber;
  }
  return Number.isFinite(value.value) ? jsonNumberText(value) : numericCellText(value.value);
};

const numericCellText = (value: number): string => {
  if (Number.isNaN(value)) return 'nan';
  if (value === Infinity) return 'inf';
  if (value === -Infinity) return '-inf';
  return String(value);
};

/**
 * Formats a value using Python scalar spelling for template and path contexts.
 *
 * @param {unknown} value - Candidate scalar or nested JSON value.
 * @returns {string} Python-compatible scalar or container representation.
 */
export const scalarText = (value: unknown): string => {
  if (value === null || value === undefined) {
    return 'None';
  }
  if (value === true) {
    return 'True';
  }
  if (value === false) {
    return 'False';
  }
  if (isJsonNumber(value)) {
    return csvCellText(value);
  }
  if (Array.isArray(value) || isJsonObject(value)) {
    return valueRepr(value);
  }
  return defaultJsonValueText(value);
};

const defaultJsonValueText = (value: unknown): string => {
  if (typeof value === 'function') {
    return Function.prototype.toString.call(value);
  }
  return String(value);
};

/**
 * Serializes a JSON-like value with Python-compatible spacing and non-finite numbers.
 *
 * Exact numeric wrappers bypass IEEE-754 reformatting and non-ASCII string code
 * units are escaped deterministically.
 *
 * @param {unknown} value - JSON-like value to serialize.
 * @returns {string} Deterministic JSON text.
 */
export const jsonDumps = (value: unknown): string => {
  if (isJsonNumber(value)) {
    return jsonNumberText(value);
  }
  if (value === null || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    return jsonQuotedString(value);
  }
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NaN';
    if (value === Infinity) return 'Infinity';
    if (value === -Infinity) return '-Infinity';
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => jsonDumps(item)).join(', ')}]`;
  }
  if (isJsonObject(value)) {
    return `{${jsonEntries(value)
      .map(([key, child]) => `${jsonQuotedString(key)}: ${jsonDumps(child)}`)
      .join(', ')}}`;
  }
  return 'null';
};

const jsonQuotedString = (value: string): string => {
  return JSON.stringify(value).replace(
    /[\u007f-\uffff]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
};

/**
 * Formats nested JSON-like values using Python and `OrderedDict` representation syntax.
 *
 * @param {unknown} value - Value to render in diagnostics.
 * @returns {string} Deterministic Python-style representation.
 */
export const valueRepr = (value: unknown): string => {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'string') return stringRepr(value);
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (isJsonNumber(value)) return csvCellText(value);
  if (typeof value === 'number') return csvCellText(value);
  if (Array.isArray(value)) return `[${value.map((item) => valueRepr(item)).join(', ')}]`;
  if (isJsonObject(value)) {
    const entries = jsonEntries(value);
    if (entries.length === 0) return 'OrderedDict()';
    return `OrderedDict({${entries
      .map(([key, child]) => `${stringRepr(key)}: ${valueRepr(child)}`)
      .join(', ')}})`;
  }
  return defaultJsonValueText(value);
};

/**
 * Applies Python truth-value semantics to supported JSON-like values.
 *
 * @param {unknown} value - Candidate value.
 * @returns {boolean} Whether Python would treat the supported value as true.
 */
export const isTruthy = (value: unknown): boolean => {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === 'string' || Array.isArray(value)) return value.length > 0;
  if (isJsonNumber(value)) return value.value !== 0;
  if (typeof value === 'number') return value !== 0;
  if (value instanceof Map) return value.size > 0;
  if (isJsonObject(value)) return jsonEntries(value).length > 0;
  return true;
};

/**
 * Maps a JSON-like value to its Python runtime type name.
 *
 * @param {unknown} value - Candidate value.
 * @returns {string} Python-compatible type label used in errors.
 */
export const typeName = (value: unknown): string => {
  if (value === null || value === undefined) return 'NoneType';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'string') return 'str';
  if (isJsonNumber(value)) return /[.eE]/.test(value.__jsonNumber) ? 'float' : 'int';
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'float';
  if (Array.isArray(value)) return 'list';
  if (isJsonObject(value)) return 'OrderedDict';
  return typeof value;
};
