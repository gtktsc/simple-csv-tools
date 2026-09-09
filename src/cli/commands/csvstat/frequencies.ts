import { decimalDisplayText, numberText, rawNumber } from '@cli/commands/csvstat/numbers';
import type { ColumnStat, CsvstatArgs, JsonValue, StatCell } from '@csv-types/csvstat';
import { isNullLike } from '@helpers/nulls';
import { expandTypedDecimalText } from '@services/inference/decimal-text';
import { exactTypedDecimalKey } from '@services/inference/exact-decimal';
import {
  formatTypedCsvCell,
  parseTimeDeltaSeconds,
  parseTypedBoolean,
  parseTypedNumber,
  type TypedColumnType,
  type TypedOptions,
} from '@services/inference/typed';

/**
 * Applies csvstat's default or explicit cap to an ordered frequency table.
 *
 * @param {ColumnStat['freq']} freq - Frequency entries ordered by descending count.
 * @param {number | undefined} freqCount - Requested limit, with zero meaning the default.
 * @returns {ColumnStat['freq']} Selected leading entries.
 */
export const limitedFrequencies = (
  freq: ColumnStat['freq'],
  freqCount: number | undefined,
): ColumnStat['freq'] => {
  const limit = freqCount === undefined || freqCount === 0 ? 5 : Math.max(0, freqCount);
  return freq.slice(0, limit);
};

/**
 * Formats a frequency key for human-readable statistics output.
 *
 * @param {ColumnStat} stat - Owning column statistics.
 * @param {string} value - Stored frequency display value.
 * @param {CsvstatArgs} args - Numeric display options.
 * @returns {string} Compatibility-formatted value.
 */
export const formatTextFrequencyValue = (
  stat: ColumnStat,
  value: string,
  args: CsvstatArgs,
): string => {
  if (value === 'None') {
    return value;
  }
  return stat.type === 'Number' ? numberText(Number(value), args) : value;
};

/**
 * Aligns one label-value pair in csvstat's text report.
 *
 * @param {string} label - Human-readable field label.
 * @param {string} value - Rendered statistic.
 * @returns {string} Indented fixed-width report line.
 */
export const textLine = (label: string, value: string): string => {
  return `\t${label.padEnd(22)} ${value}`;
};

/**
 * Maps internal inferred categories to csvstat's public labels.
 *
 * @param {TypedColumnType} type - Internal column category.
 * @returns {'Boolean' | 'Number' | 'TimeDelta' | 'Date' | 'DateTime' | 'Text'} Public label.
 */
export const typeLabel = (
  type: TypedColumnType,
): 'Boolean' | 'Number' | 'TimeDelta' | 'Date' | 'DateTime' | 'Text' => {
  if (type === 'boolean') {
    return 'Boolean';
  }
  if (type === 'number') {
    return 'Number';
  }
  if (type === 'timedelta') {
    return 'TimeDelta';
  }
  if (type === 'date') {
    return 'Date';
  }
  if (type === 'datetime') {
    return 'DateTime';
  }
  return 'Text';
};

/**
 * Parses a present cell to the runtime value used by aggregate calculations.
 *
 * @param {string} value - Source cell text.
 * @param {TypedColumnType} type - Inferred column category.
 * @param {TypedOptions} options - Locale and null parsing rules.
 * @returns {boolean | number | string} Parsed value for statistics.
 */
export const typedValue = (
  value: string,
  type: TypedColumnType,
  options: TypedOptions,
): boolean | number | string => {
  if (type === 'boolean') {
    return parseTypedBoolean(value, options) === true;
  }
  if (type === 'number') {
    return parseTypedNumber(value, options) as number;
  }
  if (type === 'timedelta') {
    return parseTimeDeltaSeconds(value) as number;
  }
  return value;
};

/**
 * Counts typed values using exact numeric equality and stable first-seen ordering.
 *
 * @param {StatCell[]} values - Source cells including missing values.
 * @param {TypedColumnType} type - Inferred column category.
 * @param {TypedOptions} options - Locale and null parsing rules.
 * @returns {ColumnStat['freq']} Entries ordered by descending count.
 */
export const frequency = (
  values: StatCell[],
  type: TypedColumnType,
  options: TypedOptions,
): ColumnStat['freq'] => {
  const counts = new Map<string, { value: string; jsonValue: JsonValue; count: number }>();
  for (const value of values) {
    const key = frequencyKey(value, type, options);
    const formatted = frequencyValue(value, type, options);
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, {
        value: formatted,
        jsonValue: frequencyJsonValue(value, type, options),
        count: 1,
      });
    }
  }
  return [...counts.values()].sort((left, right) => right.count - left.count);
};

/**
 * Produces an exact equality key for one frequency-table cell.
 *
 * @param {StatCell} value - Source cell or missing value.
 * @param {TypedColumnType} type - Inferred column category.
 * @param {TypedOptions} options - Locale and null parsing rules.
 * @returns {string} Stable equality key.
 */
export const frequencyKey = (
  value: StatCell,
  type: TypedColumnType,
  options: TypedOptions,
): string => {
  if (value === undefined || isTypedNull(value, type, options)) {
    return 'None';
  }
  if (type === 'number') {
    const exactKey = exactTypedDecimalKey(value, options.locale);
    return typeof exactKey === 'string'
      ? `Number:${exactKey}`
      : String(parseTypedNumber(value, options));
  }
  return formatTypedCsvCell(value, type, options);
};

const frequencyValue = (value: StatCell, type: TypedColumnType, options: TypedOptions): string => {
  if (value === undefined || isTypedNull(value, type, options)) {
    return 'None';
  }
  if (type === 'number') {
    return (
      decimalDisplayText(value, options.locale) ??
      expandTypedDecimalText(value, options.locale) ??
      formatTypedCsvCell(value, type, options)
    );
  }
  return formatTypedCsvCell(value, type, options);
};

const frequencyJsonValue = (
  value: StatCell,
  type: TypedColumnType,
  options: TypedOptions,
): JsonValue => {
  if (value === undefined || isTypedNull(value, type, options)) {
    return null;
  }
  return jsonValue(value, type, options);
};

/**
 * Converts a present typed cell to its JSON statistics representation.
 *
 * @param {string} value - Source cell text.
 * @param {TypedColumnType} type - Inferred column category.
 * @param {TypedOptions} options - Locale and parsing rules.
 * @returns {JsonValue} JSON-safe value with lossless numeric wrapper when needed.
 */
export const jsonValue = (
  value: string,
  type: TypedColumnType,
  options: TypedOptions,
): JsonValue => {
  if (type === 'boolean') {
    return parseTypedBoolean(value, options) === true;
  }
  if (type === 'number') {
    return rawNumber(parseTypedNumber(value, options) as number);
  }
  if (type === 'timedelta') {
    return rawNumber(parseTimeDeltaSeconds(value) as number);
  }
  if (type === 'date') {
    return formatTypedCsvCell(value, type, options);
  }
  if (type === 'datetime') {
    return formatTypedCsvCell(value, type, options).replace(' ', 'T');
  }
  return value;
};

/**
 * Applies shared null tokens plus nullable boolean parsing to one cell.
 *
 * @param {string} value - Source cell text.
 * @param {TypedColumnType} type - Inferred column category.
 * @param {TypedOptions} options - Null and locale rules.
 * @returns {boolean} Whether the value is excluded from aggregates.
 */
export const isTypedNull = (
  value: string,
  type: TypedColumnType,
  options: TypedOptions,
): boolean => {
  return (
    isNullLike(value, options) || (type === 'boolean' && parseTypedBoolean(value, options) === null)
  );
};
