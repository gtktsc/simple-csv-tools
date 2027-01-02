import { jsonStringify } from '@cli/commands/csvjson/serialization';
import { canStreamCsvjson } from '@cli/commands/csvjson/validation';
import { isRawJson, rawJson } from '@cli/commands/csvjson/values';
import { commonInferenceOptions, commonNullOptions } from '@cli/options';
import type { CliResult } from '@cli/run';
import { columnOptions } from '@cli/text-columns';
import type { ColumnType, CsvjsonArgs, CsvjsonValue, JsonObject } from '@csv-types/csvjson';
import { jsonFloatText } from '@helpers/json-values';
import { isNullLike } from '@helpers/nulls';
import { stripWhitespace } from '@helpers/whitespace';
import {
  formatTypedCsvCell,
  inferTypedColumnTypes,
  normalizeTypedNumberText,
  parseDateTimeWithFormat,
  parseDateWithFormat,
  parseTypedBoolean,
  parseTypedNumber,
} from '@services/inference/typed';
import { inferTypedLikeValue } from '@services/inference/value-inference';
import { wholeNumberText } from '@services/inference/whole-numbers';
import { valueAt } from '@services/parsing/csv';

/**
 * Converts one CSV row to a JSON object using precomputed column categories.
 *
 * Missing cells become null; present values use the inferred column categories.
 *
 * @param {readonly string[]} headers - Property names in output order.
 * @param {readonly string[]} row - Source cells to convert.
 * @param {CsvjsonArgs} args - Null, locale, and inference options.
 * @param {readonly ColumnType[]} columnTypes - Inferred category for each column.
 * @param {ReadonlySet<number>} textColumns - Columns whose cells stay exact text.
 * @returns {JsonObject} Converted row keyed by its headers.
 */
export const rowToObject = (
  headers: readonly string[],
  row: readonly string[],
  args: CsvjsonArgs,
  columnTypes: readonly ColumnType[],
  textColumns?: ReadonlySet<number>,
): JsonObject => {
  const object: JsonObject = {};

  headers.forEach((header, index) => {
    object[header] = csvjsonValue(
      valueAt(row, index),
      columnOptions(args, textColumns, index),
      columnTypes[index],
      index >= row.length,
    );
  });

  return object;
};

/**
 * Resolves the JSON conversion category for every header.
 *
 * @param {readonly string[]} headers - Headers that determine result width.
 * @param {readonly string[][]} rows - Data rows inspected for inference.
 * @param {CsvjsonArgs} args - Inference and locale options.
 * @param {ReadonlySet<number>} textColumns - Columns to keep as text.
 * @returns {ColumnType[]} One conversion category per header.
 */
export const inferColumnTypes = (
  headers: readonly string[],
  rows: readonly string[][],
  args: CsvjsonArgs,
  textColumns?: ReadonlySet<number>,
): ColumnType[] => {
  if (args.noInference) {
    return headers.map(() => 'text');
  }

  return inferTypedColumnTypes(rows, headers.length, {
    ...commonInferenceOptions(args),
    textColumns,
    integers: args.integers,
  });
};

const csvjsonValue = (
  value: string,
  args: CsvjsonArgs,
  columnType: ColumnType,
  missing = false,
): CsvjsonValue => {
  if (missing) {
    return null;
  }

  if (csvjsonValueIsNull(value, args)) {
    return null;
  }

  if (args.stream && args.noInference) {
    return value;
  }

  if (args.noInference) {
    return value;
  }

  if (columnType === 'boolean') {
    const bool = parseTypedBoolean(value, commonNullOptions(args));
    if (bool === null) {
      return null;
    }
    return rawJson(bool ? 'true' : 'false', bool ? 'True' : 'False');
  }

  if (columnType === 'number') {
    return rawJson(numberTokenJson(value, args), numberTokenKey(value, args));
  }
  if (columnType === 'timedelta') {
    return formatTypedCsvCell(value, columnType, commonInferenceOptions(args));
  }
  if (columnType === 'date') {
    return formatDateToken(value, args);
  }
  if (columnType === 'datetime') {
    return formatDateTimeToken(value, args);
  }

  return inferTypedLikeValue(value, {
    noInference: true,
    ...commonNullOptions(args),
  });
};

const csvjsonValueIsNull = (value: string, args: CsvjsonArgs): boolean =>
  !streamNoInferencePreservesNullLikeValues(args) && isNullLike(value, commonNullOptions(args));

const streamNoInferencePreservesNullLikeValues = (args: CsvjsonArgs): boolean => {
  return canStreamCsvjson(args);
};

/**
 * Inserts or replaces an ordered entry without moving an existing key.
 *
 * @param {Array<[string, unknown]>} entries - Mutable entries in emission order.
 * @param {Map<string, number>} indexes - Current key-to-entry positions.
 * @param {string} key - Property name to insert or replace.
 * @param {unknown} value - Property value to store.
 * @returns {void}
 */
export const setOrderedEntry = (
  entries: Array<[string, unknown]>,
  indexes: Map<string, number>,
  key: string,
  value: unknown,
): void => {
  const existingIndex = indexes.get(key);
  if (existingIndex === undefined) {
    indexes.set(key, entries.length);
    entries.push([key, value]);
    return;
  }
  entries[existingIndex] = [key, value];
};

/**
 * Produces a stable lookup key for a converted JSON value.
 *
 * @param {CsvjsonValue | undefined} value - Converted cell or missing value.
 * @returns {string} Stable key text, including Python-compatible null spelling.
 */
export const valueKeyString = (value: CsvjsonValue | undefined): string => {
  if (value === undefined || value === null) {
    return 'None';
  }
  if (isRawJson(value)) {
    return value.keyString;
  }
  return String(value);
};

const numberTokenJson = (value: string, args: CsvjsonArgs): string => {
  const wholeNumber = args.integers ? wholeNumberText(value, args) : undefined;
  return wholeNumber ?? jsonFloatText(parseTypedNumber(value, args) as number);
};

const numberTokenKey = (value: string, args?: Pick<CsvjsonArgs, 'locale'>): string => {
  const normalized = normalizeNumberText(value, args?.locale);
  const match = /^([+-]?)(\d*|\d*\.\d+)(?:[eE]([+-]?\d+))?$/.exec(normalized);
  if (!match) {
    return String(parseTypedNumber(value));
  }

  const sign = match[1] === '-' ? '-' : '';
  const body = match[2];
  const exponent = Number(match[3] ?? '0');
  const [integer = '', fractional = ''] = body.split('.');
  let digits = `${integer}${fractional}`.replace(/^0+/, '');
  if (digits === '') {
    return `${sign}0`;
  }

  let power = exponent - fractional.length;
  while (digits.endsWith('0')) {
    digits = digits.slice(0, -1);
    power += 1;
  }

  const adjustedExponent = digits.length + power - 1;
  if (power > 0 || adjustedExponent < -6) {
    const coefficient = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    return `${sign}${coefficient}E${adjustedExponent >= 0 ? '+' : ''}${adjustedExponent}`;
  }

  if (power === 0) {
    return `${sign}${digits}`;
  }

  const decimalIndex = digits.length + power;
  if (decimalIndex > 0) {
    return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
  }
  return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
};

const normalizeNumberText = (value: string, locale: string | undefined): string => {
  return normalizeTypedNumberText(value, locale);
};

const formatDateToken = (value: string, args: CsvjsonArgs): string => {
  const trimmed = stripWhitespace(value);
  return parseDateWithFormat(trimmed, args.dateFormat) as string;
};

const formatDateTimeToken = (value: string, args: CsvjsonArgs): string => {
  const trimmed = stripWhitespace(value);
  return (parseDateTimeWithFormat(trimmed, args.datetimeFormat) as string).replace(' ', 'T');
};

/**
 * Packages a successfully serialized JSON value as a CLI result.
 *
 * @param {unknown} value - JSON-compatible value or supported branded wrapper.
 * @param {CsvjsonArgs} args - Indentation and byte-order-mark options.
 * @param {string} stderr - Diagnostics preserved beside successful output.
 * @returns {CliResult} Successful command result.
 */
export const jsonResult = (value: unknown, args: CsvjsonArgs, stderr = ''): CliResult => {
  return {
    exitCode: 0,
    stdout: withCsvjsonBom(jsonStringify(value, args.indent), args),
    stderr,
  };
};

/**
 * Prefixes output with a UTF-8 byte-order mark when explicitly requested.
 *
 * @param {string} stdout - Serialized JSON text.
 * @param {CsvjsonArgs} args - Command options controlling BOM emission.
 * @returns {string} Output with at most one command-owned BOM prefix.
 */
export const withCsvjsonBom = (stdout: string, args: CsvjsonArgs): string => {
  return `${args.addBom ? '\uFEFF' : ''}${stdout}`;
};

export { rawJson, isRawJson, orderedJsonObject, isOrderedJsonObject } from './values.js';
