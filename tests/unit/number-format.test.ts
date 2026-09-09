import { describe, expect, it } from 'vitest';

import {
  formatNumericFloat,
  isDecimalInteger,
  isDigitString,
  parseNumericFloat,
  parseNumericInteger,
} from '@services/inference/number-format';

describe('number lexical compatibility', () => {
  it('parses supported float whitespace, Unicode digits, underscores, and specials', () => {
    const whitespace =
      '\u0009\u000a\u000b\u000c\u000d \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000';

    expect(parseNumericFloat(`${whitespace}१_२.५${whitespace}`)).toBe(12.5);
    expect(parseNumericFloat('+Infinity')).toBe(Number.POSITIVE_INFINITY);
    expect(parseNumericFloat('-inf')).toBe(Number.NEGATIVE_INFINITY);
    expect(parseNumericFloat('-NaN')).toBeNaN();
    expect(parseNumericFloat('.5e+2')).toBe(50);
    expect(formatNumericFloat(Number.NEGATIVE_INFINITY)).toBe('-inf');
  });

  it('rejects unsupported number whitespace and malformed underscores', () => {
    for (const value of [
      '\u001c1\u001c',
      '\u001d1\u001d',
      '\u001e1\u001e',
      '\u001f1\u001f',
      '\uFEFF1\uFEFF',
      '1__0',
      '1_',
    ]) {
      expect(parseNumericFloat(value)).toBeUndefined();
    }
  });

  it('parses integers and recognizes unsigned decimal strings', () => {
    expect(parseNumericInteger('\u0085+१_२\u0085')).toBe(12);
    expect(parseNumericInteger('1.0')).toBeUndefined();
    expect(isDecimalInteger('٠١٢')).toBe(true);
    expect(isDecimalInteger('+١')).toBe(false);
    expect(isDecimalInteger('')).toBe(false);
    expect(isDigitString('²①')).toBe(true);
    expect(isDigitString('Ⅻ')).toBe(false);
  });

  it('maps Unicode 16 decimal digit blocks', () => {
    for (const zero of [0x10d40, 0x116d0, 0x116da, 0x11bf0, 0x16130, 0x16d70, 0x1ccf0, 0x1e5f1]) {
      expect(
        parseNumericInteger(`${String.fromCodePoint(zero)}${String.fromCodePoint(zero + 9)}`),
      ).toBe(9);
    }
  });
});
