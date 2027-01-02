import type { TypedColumnType, TypedOptions } from '@csv-types/inference';
import { isNullLike } from '@helpers/nulls';
import { stripWhitespace } from '@helpers/whitespace';

import { isBooleanToken, parseTypedBoolean } from './typed-booleans.js';
import { parseDateTimeWithFormat } from './typed-datetime.js';
import {
  formatTimeDeltaMicroseconds,
  isTimeDeltaToken,
  parseTimeDeltaMicroseconds,
} from './typed-duration.js';
import { parseDateWithFormat } from './typed-natural-date.js';
import {
  canonicalTypedDecimalText,
  isNumberToken,
  parseTypedNumber,
  validateTypedLocale,
} from './typed-numbers.js';

export { stripWhitespace } from '@helpers/whitespace';
export type { TypedColumnType, TypedOptions } from '@csv-types/inference';
export { isBooleanToken, parseTypedBoolean } from './typed-booleans.js';
export { parseDateTimeWithFormat } from './typed-datetime.js';
export {
  formatTimeDeltaMicroseconds,
  formatTimeDeltaSeconds,
  isTimeDeltaToken,
  parseTimeDeltaMicroseconds,
  parseTimeDeltaSeconds,
  timeDeltaMicrosecondsToSeconds,
  validateTimeDeltaMicroseconds,
} from './typed-duration.js';
export { parseDateWithFormat } from './typed-natural-date.js';
export {
  canonicalTypedDecimalText,
  isNumberToken,
  normalizeTypedNumberText,
  parseTypedNumber,
  translateUnicodeDecimalDigits,
  validateTypedLocale,
} from './typed-numbers.js';

/**
 * Infers the narrowest shared value category for every CSV column.
 *
 * Missing cells do not participate in inference; an empty column defaults to boolean.
 *
 * @param {readonly string[][]} rows - Data rows to inspect without mutation.
 * @param {number} columnCount - Number of column results to produce.
 * @param {TypedOptions} options - Locale, date, and null-token parsing rules.
 * @returns {TypedColumnType[]} One inferred category per requested column.
 */
export const inferTypedColumnTypes = (
  rows: readonly string[][],
  columnCount: number,
  options: TypedOptions = {},
): TypedColumnType[] => {
  validateTypedLocale(options.locale);
  return Array.from({ length: columnCount }, (_, index) => {
    if (options.textColumns?.has(index)) return 'text';
    const values = rows.flatMap((row) => (index in row ? [row[index] ?? ''] : []));
    if (
      values.every((value) => isBooleanToken(value, options)) &&
      !(options.integers && hasOnlyNumbers(values, options))
    ) {
      return 'boolean';
    }
    if (
      options.dateFormat &&
      values.every((value) => isNullLike(value, options) || isDateToken(value, options))
    ) {
      return 'date';
    }
    if (
      options.datetimeFormat &&
      values.every((value) => isNullLike(value, options) || isDateTimeToken(value, options))
    ) {
      return 'datetime';
    }
    if (values.every((value) => isNullLike(value, options) || isNumberToken(value, options))) {
      return 'number';
    }
    if (values.every((value) => isNullLike(value, options) || isTimeDeltaToken(value))) {
      return 'timedelta';
    }
    if (values.every((value) => isNullLike(value, options) || isDateToken(value, options))) {
      return 'date';
    }
    if (values.every((value) => isNullLike(value, options) || isDateTimeToken(value, options))) {
      return 'datetime';
    }
    return 'text';
  });
};

const hasOnlyNumbers = (values: readonly string[], options: TypedOptions): boolean => {
  const filled = values.filter((value) => !isNullLike(value, options));
  return filled.length > 0 && filled.every((value) => isNumberToken(value, options));
};

/**
 * Converts one CSV field to the canonical text for its inferred category.
 *
 * Null-like values become empty fields, while text values retain their
 * original bytes.
 *
 * @param {string} value - Source field text.
 * @param {TypedColumnType} columnType - Category that controls normalization.
 * @param {TypedOptions} options - Locale, date, and null-token formatting rules.
 * @returns {string} Canonical CSV field text for the category.
 */
export const formatTypedCsvCell = (
  value: string,
  columnType: TypedColumnType,
  options: TypedOptions = {},
): string => {
  if (isNullLike(value, options)) return '';
  if (columnType === 'boolean') {
    const booleanValue = parseTypedBoolean(value, options);
    return booleanValue === null ? '' : booleanValue ? 'True' : 'False';
  }
  if (columnType === 'number') {
    return (
      canonicalTypedDecimalText(value, options.locale) ??
      String(parseTypedNumber(value, options) ?? Number(value))
    );
  }
  if (columnType === 'timedelta') {
    return formatTimeDeltaMicroseconds(parseTimeDeltaMicroseconds(value) ?? 0n);
  }
  if (columnType === 'date') return formatDateToken(value, options);
  if (columnType === 'datetime') return formatDateTimeToken(value, options);
  return value;
};

/**
 * Normalizes CSV rows using one inferred category per output column.
 *
 * Short rows are padded with empty fields and surplus input fields are
 * omitted, so every result has exactly `columnTypes.length` cells. Cells of
 * `options.textColumns` are copied unchanged.
 *
 * @param {readonly string[][]} rows - Source rows to format without mutation.
 * @param {readonly TypedColumnType[]} columnTypes - Categories for output columns.
 * @param {TypedOptions} options - Locale, date, and null-token formatting rules.
 * @returns {string[][]} Newly allocated rows with normalized field text.
 */
export const formatTypedCsvRows = (
  rows: readonly string[][],
  columnTypes: readonly TypedColumnType[],
  options: TypedOptions = {},
): string[][] =>
  rows.map((row) =>
    columnTypes.map((columnType, index) => {
      const value = row[index] ?? '';
      return options.textColumns?.has(index) || !(index in row)
        ? value
        : formatTypedCsvCell(value, columnType, options);
    }),
  );

/**
 * Reports whether text parses as a date under the configured format and locale.
 *
 * @param {string} value - Candidate field text.
 * @param {TypedOptions} options - Date format and locale rules.
 * @returns {boolean} Whether the complete value is a supported date token.
 */
export const isDateToken = (value: string, options: TypedOptions = {}): boolean =>
  parseDateWithFormat(value, options.dateFormat, options.dateLocale) !== undefined;

/**
 * Reports whether text parses as a datetime under the configured format and locale.
 *
 * @param {string} value - Candidate field text.
 * @param {TypedOptions} options - Datetime format and locale rules.
 * @returns {boolean} Whether the complete value is a supported datetime token.
 */
export const isDateTimeToken = (value: string, options: TypedOptions = {}): boolean =>
  parseDateTimeWithFormat(value, options.datetimeFormat, options.dateLocale) !== undefined;

const formatDateToken = (value: string, options: TypedOptions): string => {
  const stripped = stripWhitespace(value);
  return parseDateWithFormat(stripped, options.dateFormat, options.dateLocale) ?? stripped;
};

const formatDateTimeToken = (value: string, options: TypedOptions): string => {
  const stripped = stripWhitespace(value);
  const formatted =
    parseDateTimeWithFormat(stripped, options.datetimeFormat, options.dateLocale) ??
    stripped.replace('T', ' ');
  return options.datetimeSeparator === 'T' ? formatted.replace(' ', 'T') : formatted;
};
