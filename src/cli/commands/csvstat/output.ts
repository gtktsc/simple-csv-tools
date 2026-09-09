import {
  formatTextFrequencyValue,
  limitedFrequencies,
  textLine,
} from '@cli/commands/csvstat/frequencies';
import { lenStat } from '@cli/commands/csvstat/metrics';
import {
  boolText,
  jsonDateStatValue,
  numberText,
  rawNumber,
  statAggregateText,
  timeDeltaStatSeconds,
} from '@cli/commands/csvstat/numbers';
import { jsonStringify } from '@cli/commands/csvstat/serialization';
import type { ColumnStat, CsvstatArgs, JsonValue } from '@csv-types/csvstat';
import { stringifyCsv } from '@services/parsing/csv';

/**
 * Serializes column statistics as a stable tabular CSV report.
 *
 * @param {ColumnStat[]} stats - Computed statistics in selected-column order.
 * @param {Pick<CsvstatArgs, 'freqCount'>} args - Frequency display limit.
 * @returns {string} Complete CSV report.
 */
export const statCsv = (stats: ColumnStat[], args: Pick<CsvstatArgs, 'freqCount'>): string => {
  const headers = [
    'column_id',
    'column_name',
    'type',
    'nulls',
    'nonnulls',
    'unique',
    'min',
    'max',
    'sum',
    'mean',
    'median',
    'stdev',
    'len',
    'maxprecision',
    'freq',
  ];
  const rows = stats.map((stat) => [
    stat.columnId,
    stat.columnName,
    stat.type,
    boolText(stat.nulls),
    stat.nonnulls,
    stat.unique,
    statAggregateText(stat, stat.min),
    statAggregateText(stat, stat.max),
    statAggregateText(stat, stat.sum),
    statAggregateText(stat, stat.mean),
    numberText(stat.median),
    numberText(stat.stdev),
    stat.type === 'Text' ? lenStat(stat) : '',
    stat.maxprecision ?? '',
    limitedFrequencies(stat.freq, args.freqCount)
      .map((item) => item.value)
      .join(', '),
  ]);

  return stringifyCsv([headers, ...rows]);
};

/**
 * Serializes column statistics as JSON with compatibility numeric tokens.
 *
 * @param {ColumnStat[]} stats - Computed statistics in selected-column order.
 * @param {Pick<CsvstatArgs, 'freqCount' | 'indent'>} args - Frequency and indentation options.
 * @returns {string} Complete JSON report.
 */
export const statJson = (
  stats: ColumnStat[],
  args: Pick<CsvstatArgs, 'freqCount' | 'indent'>,
): string => {
  return jsonStringify(
    stats.map((stat) => {
      const base: Record<string, JsonValue> = {
        column_id: stat.columnId,
        column_name: stat.columnName,
        type: stat.type,
        nulls: stat.nulls,
        nonnulls: stat.nonnulls,
        unique: stat.unique,
      };

      if (stat.type === 'Number') {
        if (typeof stat.min === 'number') {
          base.min = rawNumber(stat.min);
        }
        if (typeof stat.max === 'number') {
          base.max = rawNumber(stat.max);
        }
        if (stat.sum !== undefined) {
          base.sum = rawNumber(stat.sum as number);
        }
        if (stat.mean !== undefined) {
          base.mean = rawNumber(stat.mean as number);
        }
        if (stat.median !== undefined) {
          base.median = rawNumber(stat.median);
        }
        if (stat.stdev !== undefined) {
          base.stdev = rawNumber(stat.stdev);
        }
        base.maxprecision = stat.maxprecision as number;
      }
      if (stat.type === 'Date' || stat.type === 'DateTime') {
        base.min = jsonDateStatValue(stat.min as string, stat.type);
        base.max = jsonDateStatValue(stat.max as string, stat.type);
      }
      if (stat.type === 'TimeDelta') {
        base.min = rawNumber(timeDeltaStatSeconds(stat.min));
        base.max = rawNumber(timeDeltaStatSeconds(stat.max));
        if (stat.sum !== undefined) {
          base.sum = rawNumber(timeDeltaStatSeconds(stat.sum));
        }
        if (stat.mean !== undefined) {
          base.mean = rawNumber(timeDeltaStatSeconds(stat.mean));
        }
      }
      if (stat.type === 'Text') {
        base.len = rawNumber(Number(lenStat(stat)));
      }

      base.freq = limitedFrequencies(stat.freq, args.freqCount).map((item) => ({
        value: item.jsonValue,
        count: item.count,
      }));

      return base;
    }),
    args.indent,
  );
};

/**
 * Formats one column's multi-line human-readable statistics block.
 *
 * @param {ColumnStat} stat - Computed column statistics.
 * @param {CsvstatArgs} args - Numeric and frequency display options.
 * @returns {string} Text report block.
 */
export const formatTextStat = (stat: ColumnStat, args: CsvstatArgs): string => {
  const lines = [`${String(stat.columnId).padStart(3)}. "${stat.columnName}"`, ''];
  lines.push(textLine('Type of data:', stat.type));
  lines.push(
    textLine('Contains null values:', stat.nulls ? 'True (excluded from calculations)' : 'False'),
  );
  lines.push(textLine('Non-null values:', String(stat.nonnulls)));
  lines.push(textLine('Unique values:', String(stat.unique)));

  if (
    stat.type === 'Number' ||
    stat.type === 'TimeDelta' ||
    stat.type === 'Date' ||
    stat.type === 'DateTime'
  ) {
    lines.push(textLine('Smallest value:', statAggregateText(stat, stat.min, args)));
    lines.push(textLine('Largest value:', statAggregateText(stat, stat.max, args)));
  }

  if (stat.type === 'Number') {
    lines.push(textLine('Sum:', numberText(stat.sum as number | undefined, args)));
    lines.push(textLine('Mean:', numberText(stat.mean as number | undefined, args)));
    lines.push(textLine('Median:', numberText(stat.median, args)));
    if (stat.stdev !== undefined) {
      lines.push(textLine('StDev:', numberText(stat.stdev, args)));
    }
    lines.push(textLine('Most decimal places:', String(stat.maxprecision)));
  }
  if (stat.type === 'TimeDelta') {
    if (stat.sum !== undefined) {
      lines.push(textLine('Sum:', statAggregateText(stat, stat.sum, args)));
    }
    if (stat.mean !== undefined) {
      lines.push(textLine('Mean:', statAggregateText(stat, stat.mean, args)));
    }
  }

  if (stat.type === 'Text') {
    lines.push(textLine('Longest value:', `${lenStat(stat)} characters`));
  }

  const frequencies = limitedFrequencies(stat.freq, args.freqCount);
  const [firstFrequency, ...restFrequencies] = frequencies;
  if (firstFrequency) {
    lines.push(
      textLine(
        'Most common values:',
        `${formatTextFrequencyValue(stat, firstFrequency.value, args)} (${firstFrequency.count}x)`,
      ),
    );
    for (const item of restFrequencies) {
      lines.push(
        textLine('', `${formatTextFrequencyValue(stat, item.value, args)} (${item.count}x)`),
      );
    }
  }
  lines.push('');

  return `${lines.join('\n')}\n`;
};
