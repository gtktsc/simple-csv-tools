import { describe, expect, it } from 'vitest';

import { parseSqlOptionPairs } from '@adapters/sql/options';

const parsePairs = (pairs: readonly (readonly [string, string])[]) =>
  parseSqlOptionPairs(pairs.flatMap(([key, value]) => [key, value]));

describe('SQL literal option values', () => {
  it('parses structured and scalar values', () => {
    expect(
      parsePairs([
        ['enabled', 'True'],
        ['count', '3'],
        ['items', "['x', 2]"],
        ['label', 'plain'],
      ]),
    ).toEqual({ enabled: true, count: 3, items: ['x', 2], label: 'plain' });
  });

  it('retains prototype-like keys as inert own properties', () => {
    const parsed = parsePairs([
      ['__proto__', "{'polluted': True}"],
      ['constructor', "'safe'"],
      ['nested', "{'__proto__': {'polluted': True}}"],
    ]);

    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(parsed.__proto__).toEqual({ polluted: true });
    expect(parsed.constructor).toBe('safe');
    const nested = parsed.nested as Record<string, unknown>;
    expect(Object.getPrototypeOf(nested)).toBe(Object.prototype);
    expect(Object.hasOwn(nested, '__proto__')).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('parses numeric forms without losing large integers', () => {
    expect(
      parsePairs([
        ['fraction', '.5'],
        ['hex', '0x20000000000001'],
        ['binary', '0b101'],
        ['octal', '0o10'],
        ['trailing', '1.'],
        ['positive', '9007199254740993'],
        ['negative', '-9007199254740993'],
      ]),
    ).toEqual({
      fraction: 0.5,
      hex: 9007199254740993n,
      binary: 5,
      octal: 8,
      trailing: 1,
      positive: 9007199254740993n,
      negative: -9007199254740993n,
    });
  });

  it('parses tuples, grouped signs, escaped strings, and multiline strings', () => {
    expect(
      parsePairs([
        ['tuple', '1, 9007199254740993'],
        ['signed', '-(9007199254740993)'],
        ['text', "u'a' '\\142'"],
        ['multiline', "'''line 1\nline 2'''"],
      ]),
    ).toEqual({
      tuple: [1, 9007199254740993n],
      signed: -9007199254740993n,
      text: 'ab',
      multiline: 'line 1\nline 2',
    });
  });

  it.each(['', ' ', '[1,,2]', '[1 2]', '[1, (2]', '01', '0x', '1_', '{1::2}', '1 + * 2'])(
    'rejects malformed literal syntax %#',
    (literal) => {
      expect(() => parsePairs([['value', literal]])).toThrow(SyntaxError);
    },
  );

  it('preserves valid unsupported expressions as strings', () => {
    expect(
      parsePairs([
        ['name', 'unknown'],
        ['nested', '[unknown]'],
        ['expression', '[1 + 2]'],
        ['parenthesized', '(unknown)'],
        ['mapped', '{unknown}'],
      ]),
    ).toEqual({
      name: 'unknown',
      nested: '[unknown]',
      expression: '[1 + 2]',
      parenthesized: '(unknown)',
      mapped: '{unknown}',
    });
  });
});
