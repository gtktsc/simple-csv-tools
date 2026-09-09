import { describe, expect, it } from 'vitest';

import {
  boolText,
  decimalDisplayText,
  exactDecimalSum,
  isRawJson,
  jsonDateStatValue,
  medianValue,
  numberText,
  rawNumber,
  scalarAggregateText,
  scalarNumberText,
  standardDeviation,
  statAggregateText,
  timeDeltaStatSeconds,
} from '@cli/commands/csvstat/numbers';
import type { ColumnStat } from '@csv-types/csvstat';

const stat = (type: ColumnStat['type']): ColumnStat => ({
  columnId: 0,
  columnName: 'value',
  type,
  nulls: false,
  nonnulls: 1,
  unique: 1,
  freq: [],
});

describe('csvstat numeric helpers', () => {
  it('calculates odd, even, exact, floating, and empty medians', () => {
    expect(medianValue([], {})).toBeUndefined();
    expect(medianValue([{ text: '2', value: 2 }], {})).toBe(2);
    expect(
      medianValue(
        [
          { text: '0.1', value: 0.1 },
          { text: '0.2', value: 0.2 },
        ],
        {},
      ),
    ).toBe(0.15);
    expect(
      medianValue(
        [
          { text: 'Infinity', value: Number.POSITIVE_INFINITY },
          { text: 'Infinity', value: Number.POSITIVE_INFINITY },
        ],
        {},
      ),
    ).toBe(Number.POSITIVE_INFINITY);
  });

  it('calculates exact and floating sample standard deviations', () => {
    expect(standardDeviation(['1', '2', '3'], {})).toBe(1);
    expect(standardDeviation(['1', '1'], {})).toBe(0);
    expect(standardDeviation(['-1', '-2'], {})).toBeCloseTo(Math.SQRT1_2);
    expect(standardDeviation(['1e2', '2e2'], {})).toBeCloseTo(Math.SQRT1_2 * 100);
    expect(standardDeviation(['1_000', '2_000'], {})).toBeCloseTo(Math.SQRT1_2 * 1000);
    expect(standardDeviation(['$1', '$2'], {})).toBeCloseTo(Math.SQRT1_2);
    expect(standardDeviation(['1e-101', '2e-101'], {})).toBeCloseTo(Math.SQRT1_2 * 1e-101);
    expect(standardDeviation(['1e101', '2e101'], {})).toBeCloseTo(Math.SQRT1_2 * 1e101);
    expect(standardDeviation(['1'], {})).toBeUndefined();
    expect(standardDeviation(['Infinity', '1'], {})).toBeUndefined();
    expect(standardDeviation(['NaN', '1'], {})).toBeNaN();
  });

  it('formats exponent decimals across positive and negative ranges', () => {
    expect(decimalDisplayText('12', undefined)).toBeUndefined();
    expect(decimalDisplayText('1.2e-3', undefined)).toBe('0.0012');
    expect(decimalDisplayText('-1.20e3', undefined)).toBe('-1.20E+3');
    expect(decimalDisplayText('.5e2', undefined)).toBe('5E+1');
    expect(decimalDisplayText('0e4', undefined)).toBe('0E+4');
    expect(decimalDisplayText('1,5e2', 'fr_FR')).toBe('1.5E+2');
  });

  it('formats booleans and scalar numbers', () => {
    expect(boolText(true)).toBe('True');
    expect(boolText(false)).toBe('False');
    expect(numberText(undefined)).toBe('');
    expect(numberText(2)).toBe('2');
    expect(numberText(1.23456)).toBe('1.235');
    expect(numberText(1.2, { decimalFormat: '%.5f' })).toBe('1.2');
    expect(numberText(1.25, { decimalFormat: 'invalid' })).toBe('1.25');
    expect(scalarNumberText(undefined)).toBe('None');
    expect(scalarNumberText(1.5)).toBe('1.5');
  });

  it('formats regular and timedelta aggregates', () => {
    const duration = { microseconds: 90_000_001n };
    expect(statAggregateText(stat('Number'), undefined)).toBe('');
    expect(statAggregateText(stat('Number'), 1.25)).toBe('1.25');
    expect(statAggregateText(stat('Text'), 'value')).toBe('value');
    expect(statAggregateText(stat('TimeDelta'), duration)).toBe('0:01:30.000001');
    expect(scalarAggregateText(stat('Number'), undefined)).toBe('None');
    expect(scalarAggregateText(stat('TimeDelta'), duration)).toBe('0:01:30.000001');
    expect(timeDeltaStatSeconds(duration)).toBe(90.000001);
    expect(timeDeltaStatSeconds('2.5')).toBe(2.5);
  });

  it('sums exact decimals across scales and signs', () => {
    expect(exactDecimalSum([], {})).toBe(0);
    expect(exactDecimalSum(['1.20', '2.003'], {})).toBe(3.203);
    expect(exactDecimalSum(['-1.5', '+1.5'], {})).toBe(0);
    expect(exactDecimalSum(['-.25', '.5'], {})).toBe(0.25);
    expect(exactDecimalSum(['-1.25', '0.5'], {})).toBe(-0.75);
    expect(exactDecimalSum(['1', '2'], {})).toBe(3);
    expect(exactDecimalSum(['1e2', '2'], {})).toBeUndefined();
    expect(exactDecimalSum(['1,5', '2,5'], { locale: 'fr_FR' })).toBe(4);
  });

  it('creates and detects raw JSON numbers and date values', () => {
    const finite = rawNumber(1.5);
    const infinite = rawNumber(Number.POSITIVE_INFINITY);
    expect(finite).toEqual({ __rawJson: '1.5' });
    expect(infinite).toEqual({ __rawJson: 'Infinity' });
    expect(isRawJson(finite)).toBe(true);
    expect(isRawJson(null)).toBe(false);
    expect(isRawJson({ value: 1 })).toBe(false);
    expect(jsonDateStatValue('2024-01-02 03:04:05', 'DateTime')).toBe('2024-01-02T03:04:05');
    expect(jsonDateStatValue('2024-01-02', 'Date')).toBe('2024-01-02');
  });
});
