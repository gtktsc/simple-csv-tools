import { describe, expect, it } from 'vitest';

import { exactTypedDecimalKey } from '@services/inference/exact-decimal';

describe('exactTypedDecimalKey', () => {
  it('uses exact Decimal equality for finite values', () => {
    expect(exactTypedDecimalKey('1e3')).toBe(exactTypedDecimalKey('1000.0'));
    expect(exactTypedDecimalKey('-0')).toBe(exactTypedDecimalKey('0'));
    expect(exactTypedDecimalKey('.5')).toBe(exactTypedDecimalKey('0.50'));
    expect(exactTypedDecimalKey('-1')).not.toBe(exactTypedDecimalKey('1'));
    expect(exactTypedDecimalKey('1.000,0', 'de_DE')).toBe(exactTypedDecimalKey('1000'));
    expect(exactTypedDecimalKey('9007199254740992')).not.toBe(
      exactTypedDecimalKey('9007199254740993'),
    );
  });

  it('preserves infinity signs and marks NaN as unmatchable', () => {
    expect(exactTypedDecimalKey('Infinity')).toBe(exactTypedDecimalKey('+inf'));
    expect(exactTypedDecimalKey('-Infinity')).not.toBe(exactTypedDecimalKey('Infinity'));
    expect(exactTypedDecimalKey('NaN')).toBeNull();
    expect(exactTypedDecimalKey('-NaN123')).toBeNull();
  });

  it('rejects non-Decimal text', () => {
    expect(exactTypedDecimalKey('not-a-number')).toBeUndefined();
  });

  it('uses the configured Decimal context before computing equality', () => {
    expect(exactTypedDecimalKey('1.2345678901234567890123456785')).toBe(
      exactTypedDecimalKey('1.234567890123456789012345678'),
    );
    expect(exactTypedDecimalKey('1e-1000027')).toBe(exactTypedDecimalKey('0'));
    expect(exactTypedDecimalKey('1e1000000000000000000')).toBeUndefined();
    expect(() => exactTypedDecimalKey('1e1000000')).toThrow(
      "Overflow: [<class 'decimal.Overflow'>]",
    );
  });
});
