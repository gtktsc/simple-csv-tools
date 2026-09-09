import {
  frequency,
  frequencyKey,
  isTypedNull,
  limitedFrequencies,
  typedValue,
  typeLabel,
} from '@cli/commands/csvstat/frequencies';
import {
  boolText,
  exactDecimalSum,
  medianValue,
  scalarAggregateText,
  scalarNumberText,
  standardDeviation,
} from '@cli/commands/csvstat/numbers';
import type { ColumnStat, CsvstatArgs, StatCell, TimeDeltaStatValue } from '@csv-types/csvstat';
import { typedDecimalPlaces } from '@services/inference/decimal-text';
import {
  formatTypedCsvCell,
  parseTimeDeltaMicroseconds,
  parseTypedNumber,
  type TypedColumnType,
  type TypedOptions,
  validateTimeDeltaMicroseconds,
} from '@services/inference/typed';

export { isTimeDeltaStatValue } from './numbers.js';

/**
 * Computes descriptive statistics for one CSV column.
 * Uses exact decimal arithmetic and source-text frequency keys when possible.
 *
 * @param {{ columnId: number; columnName: string; columnType: TypedColumnType; values: StatCell[]; options: TypedOptions }} input - Column identity, values, and inference rules.
 * @param {number} input.columnId - One-based output identifier.
 * @param {string} input.columnName - Normalized header name.
 * @param {TypedColumnType} input.columnType - Inferred value category.
 * @param {StatCell[]} input.values - Source values including missing cells.
 * @param {TypedOptions} input.options - Locale and null parsing rules.
 * @returns {ColumnStat} Complete statistics model for serialization.
 */
export const columnStats = (input: {
  columnId: number;
  columnName: string;
  columnType: TypedColumnType;
  values: StatCell[];
  options: TypedOptions;
}): ColumnStat => {
  const present = input.values.filter((value): value is string => presentStatValue(value, input));
  const typedValues = present.map((value) => typedValue(value, input.columnType, input.options));
  const numberValues = typedValues.filter((value): value is number => typeof value === 'number');
  const parsedNumberEntries =
    input.columnType === 'number'
      ? present.map((value) => ({
          text: value,
          value: parseTypedNumber(value, input.options) as number,
        }))
      : [];
  const numberEntries = validNumberStatEntries(parsedNumberEntries);
  const freq = frequency(input.values, input.columnType, input.options);
  const base = {
    columnId: input.columnId,
    columnName: input.columnName,
    type: typeLabel(input.columnType),
    nulls: present.length !== input.values.length,
    nonnulls: present.length,
    unique: new Set(
      input.values.map((value) => frequencyKey(value, input.columnType, input.options)),
    ).size,
    freq,
  };

  if (input.columnType !== 'number') {
    if (input.columnType === 'timedelta') {
      const values = present
        .map(parseTimeDeltaMicroseconds)
        .filter((value): value is bigint => value !== undefined);
      const sorted = [...values].sort(compareBigInts);
      const sum = values.reduce((total, value) => total + value, 0n);
      let sumValue: TimeDeltaStatValue | undefined;
      let meanValue: TimeDeltaStatValue | undefined;
      try {
        validateTimeDeltaMicroseconds(sum);
        sumValue = timeDeltaStatValue(sum);
        meanValue =
          values.length > 0
            ? timeDeltaStatValue(divideTimeDeltaMicroseconds(sum, values.length))
            : undefined;
      } catch (error) {
        if (!(error instanceof Error) || !error.message.startsWith('OverflowError:')) {
          throw error;
        }
        sumValue = undefined;
        meanValue = undefined;
      }
      return {
        ...base,
        min: sorted[0] === undefined ? undefined : timeDeltaStatValue(sorted[0]),
        max: sorted.at(-1) === undefined ? undefined : timeDeltaStatValue(sorted.at(-1) as bigint),
        sum: sumValue,
        mean: meanValue,
      };
    }
    if (input.columnType === 'date' || input.columnType === 'datetime') {
      const sortedDates = present
        .map((value) => formatTypedCsvCell(value, input.columnType, input.options))
        .sort();
      return {
        ...base,
        min: sortedDates[0],
        max: sortedDates.at(-1),
      };
    }
    return {
      ...base,
      len: Math.max(
        0,
        ...present.map(
          (value) => Array.from(formatTypedCsvCell(value, input.columnType, input.options)).length,
        ),
      ),
    };
  }

  const sortedEntries = [...numberEntries].sort((left, right) => left.value - right.value);
  const sorted = sortedEntries.map((entry) => entry.value);
  const sum =
    exactDecimalSum(present, input.options) ??
    numberValues.reduce((total, value) => total + value, 0);
  const mean = numberValues.length > 0 ? sum / numberValues.length : undefined;
  const median = medianValue(sortedEntries, input.options);

  return {
    ...base,
    min: sorted[0],
    max: sorted.at(-1),
    sum,
    mean,
    median,
    stdev: standardDeviation(present, input.options),
    maxprecision: Math.max(
      0,
      ...present.map((value) => typedDecimalPlaces(value, input.options.locale)),
    ),
  };
};

const presentStatValue = (
  value: StatCell,
  input: { columnType: TypedColumnType; options: TypedOptions },
): value is string => value !== undefined && !isTypedNull(value, input.columnType, input.options);

const validNumberStatEntries = (
  entries: Array<{ text: string; value: number }>,
): Array<{ text: string; value: number }> => {
  if (entries.length <= 1) return entries;
  return entries.some((entry) => Number.isNaN(entry.value)) ? [] : entries;
};

const compareBigInts = (left: bigint, right: bigint): number => {
  return left === right ? 0 : left < right ? -1 : 1;
};

const timeDeltaStatValue = (microseconds: bigint): TimeDeltaStatValue => {
  return { microseconds };
};

const divideTimeDeltaMicroseconds = (microseconds: bigint, divisor: number): bigint => {
  const sign = microseconds < 0n ? -1n : 1n;
  const absolute = microseconds < 0n ? -microseconds : microseconds;
  const bigintDivisor = BigInt(divisor);
  let quotient = absolute / bigintDivisor;
  const remainder = absolute % bigintDivisor;
  if (
    remainder * 2n > bigintDivisor ||
    (remainder * 2n === bigintDivisor && quotient % 2n === 1n)
  ) {
    quotient += 1n;
  }
  return sign * quotient;
};

/**
 * Renders the single operation requested by a scalar csvstat flag.
 *
 * @param {CsvstatArgs} args - Parsed operation and display options.
 * @param {ColumnStat[]} stats - Computed column statistics.
 * @returns {string | undefined} Scalar report, or undefined for full-report mode.
 */
export const scalarStat = (args: CsvstatArgs, stats: ColumnStat[]): string | undefined => {
  if (args.type) {
    return scalarStatLines(stats, (stat) => stat.type);
  }
  if (args.unique) {
    return scalarStatLines(stats, (stat) => String(stat.unique));
  }
  if (args.nulls) {
    return scalarStatLines(stats, (stat) => boolText(stat.nulls));
  }
  if (args.nonNulls) {
    return scalarStatLines(stats, (stat) => String(stat.nonnulls));
  }
  if (args.mean) {
    return scalarStatLines(stats, (stat) => scalarAggregateText(stat, stat.mean, args));
  }
  if (args.sum) {
    return scalarStatLines(stats, (stat) => scalarAggregateText(stat, stat.sum, args));
  }
  if (args.median) {
    return scalarStatLines(stats, (stat) => scalarNumberText(stat.median, args));
  }
  if (args.min) {
    return scalarStatLines(stats, (stat) => scalarAggregateText(stat, stat.min, args));
  }
  if (args.max) {
    return scalarStatLines(stats, (stat) => scalarAggregateText(stat, stat.max, args));
  }
  if (args.stdev) {
    return scalarStatLines(stats, (stat) => scalarNumberText(stat.stdev, args));
  }
  if (args.len) {
    return scalarStatLines(stats, lenStat);
  }
  if (args.maxPrecision) {
    return scalarStatLines(stats, (stat) =>
      stat.maxprecision === undefined ? 'None' : String(stat.maxprecision),
    );
  }
  if (args.freq) {
    return scalarStatLines(stats, (stat) => formatFrequencyStat(stat, args));
  }
  return undefined;
};

const scalarStatLines = (
  stats: ColumnStat[],
  valueForStat: (stat: ColumnStat) => string,
): string => {
  if (stats.length > 1) {
    return `${stats.map((stat) => prefixedScalarStat(stat, valueForStat(stat))).join('\n')}\n`;
  }
  return `${stats.map(valueForStat).join('\n')}\n`;
};

const prefixedScalarStat = (stat: ColumnStat, value: string): string => {
  return `${String(stat.columnId).padStart(3)}. ${stat.columnName}: ${value}`;
};

/**
 * Formats longest-value length only for text columns.
 *
 * @param {ColumnStat} stat - Computed column statistics.
 * @returns {string} Length text or Python-compatible None.
 */
export const lenStat = (stat: ColumnStat): string => {
  if (stat.type !== 'Text') {
    return 'None';
  }
  return String(stat.len);
};

const formatFrequencyStat = (stat: ColumnStat, args: CsvstatArgs): string => {
  return `{ ${limitedFrequencies(stat.freq, args.freqCount)
    .map((item) => `"${item.value}": ${item.count}`)
    .join(', ')} }`;
};
