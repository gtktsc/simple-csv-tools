import { describe, expect, it } from 'vitest';

import { int64Text, wholeNumberText } from '@services/inference/whole-numbers';

describe('wholeNumberText', () => {
  it.each([
    ['7', '7'],
    ['-7.000', '-7'],
    ['1,234,567', '1234567'],
    ['1e3', '1000'],
    ['120e-1', '12'],
    ['-0', '0'],
    ['123456789012345678901234567890', '123456789012345678901234567890'],
    ['1.5', undefined],
    ['1e-3', undefined],
    ['1e9999999', undefined],
  ])('reads %s', (value, expected) => {
    expect(wholeNumberText(value)).toBe(expected);
  });

  it('uses the decimal and grouping marks of the locale', () => {
    expect(wholeNumberText('1.234,0', { locale: 'de_DE' })).toBe('1234');
    expect(wholeNumberText('1,5', { locale: 'de_DE' })).toBeUndefined();
  });
});

describe('int64Text', () => {
  it.each([
    ['9223372036854775807', '9223372036854775807'],
    ['9223372036854775808', undefined],
    ['-9223372036854775808', '-9223372036854775808'],
    ['-9223372036854775809', undefined],
    ['0.5', undefined],
  ])('reads %s', (value, expected) => {
    expect(int64Text(value)).toBe(expected);
  });
});
