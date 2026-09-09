import { describe, expect, it, vi } from 'vitest';

import {
  decimalRound,
  decimalSum,
  formatDecimal,
  parseSchemaDecimal,
} from '@services/schema/decimal';

describe('exact schema decimal', () => {
  it.each([
    ['  +001,234.5e-1  ', undefined, 3, '123.450'],
    ['١٢٣٤٫٥٠', 'ar-EG', 2, '1234.50'],
    ['12,34,567.8', 'en-IN', 2, '1234567.80'],
    ['-0.00', undefined, 2, '0.00'],
    ['1e3', undefined, 0, '1000'],
    ['.5', undefined, 1, '0.5'],
  ])('parses %s exactly', (value, locale, scale, expected) => {
    expect(parseSchemaDecimal(value, { locale, scale }).canonical).toBe(expected);
  });

  it.each([
    ['1,23.00', undefined, 2, 'grouping'],
    ['1,234.5.6', undefined, 2, 'decimal separator'],
    ['1 2', undefined, 2, 'whitespace'],
    ['$1.00', undefined, 2, 'mantissa'],
    ['1%', undefined, 2, 'mantissa'],
    ['1_000', undefined, 2, 'mantissa'],
    ['NaN', undefined, 2, 'mantissa'],
    ['Infinity', undefined, 2, 'mantissa'],
    ['1.234', undefined, 2, 'scale'],
    ['100', undefined, 38, 'integer digits'],
  ])('rejects %s', (value, locale, scale, message) => {
    expect(() => parseSchemaDecimal(value, { locale, scale })).toThrow(message);
  });

  it('enforces scale and DECIMAL(38, scale) bounds', () => {
    expect(parseSchemaDecimal('9'.repeat(38), { scale: 0 }).canonical).toBe('9'.repeat(38));
    expect(() => parseSchemaDecimal(`1${'0'.repeat(38)}`, { scale: 0 })).toThrow('integer digits');
    expect(parseSchemaDecimal('0.' + '1'.repeat(38), { scale: 38 }).canonical).toBe(
      '0.' + '1'.repeat(38),
    );
    expect(() => parseSchemaDecimal('1', { scale: -1 })).toThrow('0..38');
    expect(() => parseSchemaDecimal('1', { scale: 39 })).toThrow('0..38');
    expect(() => parseSchemaDecimal('1e100001')).toThrow('supported input size');
    expect(() => parseSchemaDecimal('1e-100001')).toThrow('supported input size');
  });

  it('sums different scales with an unbounded BigInt accumulator', () => {
    expect(decimalSum(['1.2', '3.450', '-0.05', null])).toBe('4.600');
    expect(decimalSum([`${'9'.repeat(38)}.00`, '1.00'])).toBe(`${'1'.padEnd(39, '0')}.00`);
    expect(decimalSum([null, null])).toBeNull();
    expect(decimalSum(['1.2', '3.45'], 4)).toBe('4.6500');
  });

  it('rounds half away from zero without IEEE-754', () => {
    expect(decimalRound('1.005', 2)).toBe('1.01');
    expect(decimalRound('-1.005', 2)).toBe('-1.01');
    expect(decimalRound('999.9', 0)).toBe('1000');
    expect(decimalRound(12n, 3)).toBe('12.000');
    expect(() => decimalRound(1.25, 1)).toThrow('REAL');
    expect(() => decimalRound(1, 0)).toThrow('REAL');
  });

  it.each([
    ['', 'mantissa is empty'],
    ['+-1', 'one leading sign'],
    ['--1', 'one leading sign'],
    ['1e2e3', 'exponent is invalid'],
    ['1e', 'exponent is invalid'],
    ['1e+', 'exponent is invalid'],
    ['1e999999999999999999999', 'exponent is out of range'],
    ['1.2,3', 'grouping is not allowed'],
    ['1.2 3', 'internal whitespace'],
    ['1.x', 'mantissa is invalid'],
    ['.', 'mantissa is invalid'],
    ['1,,000', 'grouping is invalid'],
    ['1,00', 'grouping is invalid'],
    ['1234,567', 'grouping is invalid'],
    ['1,23,456', 'grouping is invalid'],
  ])('rejects decimal syntax edge %s', (value, message) => {
    expect(() => parseSchemaDecimal(value)).toThrow(message);
  });

  it('supports unbounded parsing and locale errors explicitly', () => {
    expect(
      parseSchemaDecimal('1'.repeat(40), { scale: 0, enforcePrecision: false }).canonical,
    ).toBe('1'.repeat(40));
    expect(() => parseSchemaDecimal('1', { locale: 'not_a_locale!' })).toThrow(
      'invalid decimal locale',
    );
    expect(parseSchemaDecimal('१२३.४', { scale: 1 }).canonical).toBe('123.4');
  });

  it('uses no-group locale defaults when Intl omits grouping metadata', () => {
    const originalIntl = Intl;
    class NumberFormatMock {
      formatToParts(): Intl.NumberFormatPart[] {
        return [
          { type: 'integer', value: '123' },
          { type: 'decimal', value: '.' },
          { type: 'fraction', value: '4' },
        ];
      }
    }
    vi.stubGlobal('Intl', { NumberFormat: NumberFormatMock });
    try {
      expect(parseSchemaDecimal('123.4', { locale: 'en-US' }).canonical).toBe('123.4');
    } finally {
      vi.stubGlobal('Intl', originalIntl);
    }
  });

  it('validates fixed-scale sums and accepts exact integer inputs', () => {
    expect(decimalSum([1n, -2n, '3.0'], 1)).toBe('2.0');
    expect(() => decimalSum(['1'], -1)).toThrow('0..38');
    expect(() => decimalSum(['1.23'], 1)).toThrow('exceeds 1');
    expect(() => decimalSum([1])).toThrow('REAL');
  });

  it('covers non-rounding, below-half, exact-half, and scale validation', () => {
    expect(decimalRound('1.2', 3)).toBe('1.200');
    expect(decimalRound('1.24', 1)).toBe('1.2');
    expect(decimalRound('1.25', 1)).toBe('1.3');
    expect(decimalRound('-1.24', 1)).toBe('-1.2');
    expect(() => decimalRound('1', 39)).toThrow('0..38');
    expect(formatDecimal(0n, 0)).toBe('0');
    expect(formatDecimal(-12n, 1)).toBe('-1.2');
    expect(formatDecimal(0n, 2)).toBe('0.00');
    expect(() => formatDecimal(1n, 1.5)).toThrow('0..38');
  });
});
