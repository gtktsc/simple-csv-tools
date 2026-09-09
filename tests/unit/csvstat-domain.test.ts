import { describe, expect, it } from 'vitest';

import {
  formatTextFrequencyValue,
  frequency,
  frequencyKey,
  isTypedNull,
  jsonValue,
  limitedFrequencies,
  textLine,
  typedValue,
  typeLabel,
} from '@cli/commands/csvstat/frequencies';
import { columnStats, lenStat, scalarStat } from '@cli/commands/csvstat/metrics';
import { rawNumber } from '@cli/commands/csvstat/numbers';
import { formatTextStat, statCsv, statJson } from '@cli/commands/csvstat/output';
import { jsonStringify } from '@cli/commands/csvstat/serialization';
import { validateCsvstatArgs } from '@cli/commands/csvstat/validation';
import type { ColumnStat, CsvstatArgs } from '@csv-types/csvstat';
import type { TypedColumnType, TypedOptions } from '@services/inference/typed';

const options: TypedOptions = { nullValues: ['NA'] };

const args = (overrides: Partial<CsvstatArgs> = {}): CsvstatArgs => ({
  _: [],
  ...overrides,
});

const collect = (
  columnName: string,
  columnType: TypedColumnType,
  values: Array<string | undefined>,
  overrides: Partial<TypedOptions> = {},
): ColumnStat =>
  columnStats({
    columnId: 1,
    columnName,
    columnType,
    values,
    options: { ...options, ...overrides },
  });

describe('csvstat domain collection', () => {
  it('collects numeric aggregates, precision, nulls, and frequencies', () => {
    const stat = collect('number', 'number', ['1.20', '2.3', '1.2', 'NA', undefined]);
    expect(stat).toMatchObject({
      type: 'Number',
      nulls: true,
      nonnulls: 3,
      unique: 3,
      min: 1.2,
      max: 2.3,
      sum: 4.7,
      mean: 4.7 / 3,
      median: 1.2,
      maxprecision: 1,
    });
    expect(stat.stdev).toBeCloseTo(0.635085296);
    expect(stat.freq[0]).toMatchObject({ value: '1.20', count: 2 });
  });

  it('handles empty, singleton, NaN, and infinite numeric columns', () => {
    expect(collect('empty', 'number', []).min).toBeUndefined();
    expect(collect('one', 'number', ['1']).stdev).toBeUndefined();
    const nan = collect('nan', 'number', ['NaN', '1']);
    expect(nan.min).toBeUndefined();
    expect(nan.sum).toBeNaN();
    const infinity = collect('infinity', 'number', ['Infinity', '1']);
    expect(infinity.max).toBe(Number.POSITIVE_INFINITY);
    expect(infinity.stdev).toBeUndefined();
  });

  it('collects precision and sample deviation for decimals without an integer part', () => {
    const stat = collect('fraction', 'number', ['.1', '.3']);

    expect(stat).toMatchObject({ min: 0.1, max: 0.3, sum: 0.4, mean: 0.2, maxprecision: 1 });
    expect(stat.stdev).toBeCloseTo(Math.SQRT1_2 * 0.2, 14);
  });

  it('collects text, boolean, date, and datetime columns', () => {
    expect(collect('text', 'text', ['😀a', '', undefined])).toMatchObject({
      type: 'Text',
      len: 2,
      nulls: true,
    });
    expect(collect('flag', 'boolean', ['True', 'False', ',,'])).toMatchObject({
      type: 'Boolean',
      nonnulls: 2,
      nulls: true,
    });
    expect(collect('date', 'date', ['2024-02-01', '2023-01-01'])).toMatchObject({
      type: 'Date',
      min: '2023-01-01',
      max: '2024-02-01',
    });
    expect(
      collect('datetime', 'datetime', ['2024-01-01 02:00:00', '2024-01-01 01:00:00']),
    ).toMatchObject({
      type: 'DateTime',
      min: '2024-01-01 01:00:00',
      max: '2024-01-01 02:00:00',
    });
  });

  it('collects exact duration aggregates with banker rounding', () => {
    const roundedUp = collect('duration', 'timedelta', ['0.000001 seconds', '0.000002 seconds']);
    expect(roundedUp).toMatchObject({
      type: 'TimeDelta',
      min: { microseconds: 1n },
      max: { microseconds: 2n },
      sum: { microseconds: 3n },
      mean: { microseconds: 2n },
    });
    expect(
      collect('duration', 'timedelta', ['-0.000001 seconds', '-0.000002 seconds']).mean,
    ).toEqual({ microseconds: -2n });
    expect(
      collect('duration', 'timedelta', ['0.000001 seconds', '0.000002 seconds', '0.000002 seconds'])
        .mean,
    ).toEqual({ microseconds: 2n });
    expect(collect('duration', 'timedelta', []).mean).toBeUndefined();
  });

  it('suppresses overflowing duration sums and means', () => {
    const stat = collect('duration', 'timedelta', ['999999999 days', '999999999 days']);
    expect(stat.min).toEqual({ microseconds: 86_399_999_913_600_000_000n });
    expect(stat.sum).toBeUndefined();
    expect(stat.mean).toBeUndefined();
  });
});

describe('csvstat frequency values', () => {
  it('labels and converts every inferred type', () => {
    expect(
      ['boolean', 'number', 'timedelta', 'date', 'datetime', 'text'].map((type) =>
        typeLabel(type as TypedColumnType),
      ),
    ).toEqual(['Boolean', 'Number', 'TimeDelta', 'Date', 'DateTime', 'Text']);
    expect(typedValue('True', 'boolean', options)).toBe(true);
    expect(typedValue('2.5', 'number', options)).toBe(2.5);
    expect(typedValue('1:30', 'timedelta', options)).toBe(90);
    expect(typedValue('value', 'text', options)).toBe('value');
  });

  it('creates stable frequency keys and JSON values', () => {
    expect(frequencyKey(undefined, 'text', options)).toBe('None');
    expect(frequencyKey('NA', 'text', options)).toBe('None');
    expect(frequencyKey('1.0', 'number', options)).toBe('Number:finite:+1e0');
    expect(frequencyKey('NaN', 'number', options)).toBe('NaN');
    expect(frequencyKey('2024-01-01', 'date', options)).toBe('2024-01-01');

    expect(jsonValue('True', 'boolean', options)).toBe(true);
    expect(jsonValue('1.5', 'number', options)).toEqual(rawNumber(1.5));
    expect(jsonValue('1:30', 'timedelta', options)).toEqual(rawNumber(90));
    expect(jsonValue('2024-01-01', 'date', options)).toBe('2024-01-01');
    expect(jsonValue('2024-01-01 01:02:03', 'datetime', options)).toBe('2024-01-01T01:02:03');
    expect(jsonValue('text', 'text', options)).toBe('text');
  });

  it('counts, sorts, limits, and formats frequencies', () => {
    const freq = frequency(['b', 'a', 'b', undefined, 'NA'], 'text', options);
    expect(freq.map(({ value, count }) => [value, count])).toEqual([
      ['b', 2],
      ['None', 2],
      ['a', 1],
    ]);
    expect(limitedFrequencies(freq, undefined)).toHaveLength(3);
    expect(limitedFrequencies(freq, 0)).toHaveLength(3);
    expect(limitedFrequencies(freq, 1)).toHaveLength(1);
    expect(limitedFrequencies(freq, -1)).toEqual([]);
    expect(formatTextFrequencyValue(collect('n', 'number', ['1']), 'None', args())).toBe('None');
    expect(formatTextFrequencyValue(collect('n', 'number', ['1.25']), '1.25', args())).toBe('1.25');
    expect(formatTextFrequencyValue(collect('t', 'text', ['a']), 'a', args())).toBe('a');
    expect(textLine('Label:', 'value')).toContain('Label:');
  });

  it('detects nulls including invalid booleans', () => {
    expect(isTypedNull('NA', 'text', options)).toBe(true);
    expect(isTypedNull(',,', 'boolean', options)).toBe(true);
    expect(isTypedNull('True', 'boolean', options)).toBe(false);
  });
});

describe('csvstat output and validation', () => {
  const stats = [
    collect('number', 'number', ['1.2', '2.4']),
    collect('duration', 'timedelta', ['1:00', '2:00']),
    collect('date', 'date', ['2024-01-01']),
    collect('datetime', 'datetime', ['2024-01-01 01:00:00']),
    collect('text', 'text', ['hello']),
  ];

  it('serializes full CSV, compact JSON, and pretty JSON output', () => {
    expect(statCsv(stats, { freqCount: 1 })).toContain('column_id,column_name,type');
    const compact = statJson(stats, { freqCount: 1 });
    expect(compact).toContain('"column_name": "duration"');
    expect(compact).toContain('"column_name": "datetime"');
    expect(compact).toContain('"len": 5.0');
    const pretty = statJson(stats, { freqCount: 0, indent: 2 });
    expect(pretty).toContain('\n  {\n    "column_id"');
  });

  it('formats detailed text for every statistic family', () => {
    const output = stats.map((stat) => formatTextStat(stat, args({ freqCount: 2 }))).join('');
    expect(output).toContain('StDev:');
    expect(output).toContain('Most decimal places:');
    expect(output).toContain('Sum:');
    expect(output).toContain('Longest value:');
    expect(output).toContain('Most common values:');
  });

  it('reports that null values are excluded from text statistics', () => {
    const stat = collect('number', 'number', ['1', 'NA', undefined]);
    const output = formatTextStat(stat, args());

    expect(output).toContain('Contains null values:  True (excluded from calculations)');
    expect(output).toMatch(/Non-null values: +1\n/);
  });

  it('preserves duration bounds while omitting overflowing JSON aggregates', () => {
    const stat = collect('duration', 'timedelta', ['999999999 days', '999999999 days']);
    const [output] = JSON.parse(statJson([stat], {})) as Array<Record<string, unknown>>;

    expect(output).toMatchObject({
      type: 'TimeDelta',
      min: 86_399_999_913_600,
      max: 86_399_999_913_600,
      nonnulls: 2,
    });
    expect(output).not.toHaveProperty('sum');
    expect(output).not.toHaveProperty('mean');
  });

  it('omits unavailable numeric and duration aggregates from JSON and text', () => {
    const emptyNumber = collect('empty-number', 'number', []);
    const singleton = collect('singleton', 'number', ['1']);
    const emptyDuration = collect('empty-duration', 'timedelta', []);
    const overflowingDuration = collect('overflow-duration', 'timedelta', [
      '999999999 days',
      '999999999 days',
    ]);
    const text = collect('plain', 'text', ['x']);
    const json = statJson([emptyNumber, singleton, emptyDuration, text], { freqCount: 1 });

    expect(json).toContain('"column_name": "empty-number"');
    expect(json).not.toContain('"stdev":');
    expect(json).not.toContain('"sum": null');
    expect(formatTextStat(emptyNumber, args())).not.toContain('StDev:');
    expect(formatTextStat(emptyDuration, args())).toContain('Sum:');
    expect(formatTextStat(overflowingDuration, args())).not.toContain('Sum:');
    expect(formatTextStat(text, args())).toContain('Contains null values:  False');
  });

  it('selects every scalar operation and prefixes multiple columns', () => {
    const operations: Array<keyof CsvstatArgs> = [
      'type',
      'unique',
      'nulls',
      'nonNulls',
      'mean',
      'sum',
      'median',
      'min',
      'max',
      'stdev',
      'len',
      'maxPrecision',
      'freq',
    ];
    for (const operation of operations) {
      const operationArgs = args({ [operation]: true, freqCount: 1 });
      expect(scalarStat(operationArgs, stats)).toContain('1. number:');
    }
    expect(scalarStat(args(), stats)).toBeUndefined();
    expect(lenStat(stats[0])).toBe('None');
    expect(lenStat(stats[4])).toBe('5');
  });

  it('serializes primitive, raw, array, object, and empty JSON forms', () => {
    expect(jsonStringify(rawNumber(1.2))).toBe('1.2');
    expect(jsonStringify(null)).toBe('null');
    expect(jsonStringify(true)).toBe('true');
    expect(jsonStringify('x')).toBe('"x"');
    expect(jsonStringify([])).toBe('[]');
    expect(jsonStringify({ a: 1 })).toBe('{"a": 1}');
    expect(jsonStringify([], 2)).toBe('[]');
    expect(jsonStringify({}, 2)).toBe('{\n\n}');
    expect(jsonStringify({ a: [1, 2] }, 0)).toContain('\n"a": [');
  });

  it('rejects incompatible operation combinations', () => {
    expect(validateCsvstatArgs(args({ mean: true, sum: true }))?.stderr).toContain(
      'Only one operation argument',
    );
    expect(validateCsvstatArgs(args({ mean: true, csv: true }))?.stderr).toContain(
      'You may not specify --csv',
    );
    expect(validateCsvstatArgs(args({ mean: true, json: true }))?.stderr).toContain(
      'You may not specify --json',
    );
    expect(validateCsvstatArgs(args({ mean: true, count: true }))?.stderr).toContain(
      'You may not specify --count',
    );
    expect(validateCsvstatArgs(args({ csv: true }))).toBeUndefined();
  });
});
