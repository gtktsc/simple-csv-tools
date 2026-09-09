import { describe, expect, it } from 'vitest';

import { matchColumnIdentifier, parseColumnIdentifiers, parseList } from '../../src/api/cli.js';

const headers = ['id', 'name', 'i_work_here', '1', 'more-header-values', 'stuff', 'blueberry'];

describe('public CLI helpers', () => {
  it('matches named column identifiers', () => {
    expect(matchColumnIdentifier(headers, 'i_work_here')).toBe(2);
    expect(matchColumnIdentifier(headers, 'i_work_here', { columnOffset: 0 })).toBe(2);
  });

  it('matches numeric column identifiers', () => {
    expect(matchColumnIdentifier(headers, 3)).toBe(2);
    expect(matchColumnIdentifier(headers, 3, { columnOffset: 0 })).toBe(3);
  });

  it('treats integer-like names as positional identifiers', () => {
    expect(matchColumnIdentifier(headers, '1')).toBe(0);
    expect(matchColumnIdentifier(headers, '1', { columnOffset: 0 })).toBe(1);
  });

  it('parses column identifiers and exclusions', () => {
    expect(parseColumnIdentifiers('i_work_here,1,name', headers)).toEqual([2, 0, 1]);
    expect(parseColumnIdentifiers('i_work_here,1,name', headers, { columnOffset: 0 })).toEqual([
      2, 1, 1,
    ]);
    expect(
      parseColumnIdentifiers('i_work_here,1,name', headers, {
        columnOffset: 0,
        excludedColumns: 'i_work_here,foobar',
      }),
    ).toEqual([1, 1]);
  });

  it('parses closed ranges', () => {
    expect(parseColumnIdentifiers('1:3', headers)).toEqual([0, 1, 2]);
    expect(parseColumnIdentifiers('1:3', headers, { columnOffset: 0 })).toEqual([1, 2, 3]);
    expect(parseColumnIdentifiers('2-4', headers)).toEqual([1, 2, 3]);
    expect(parseColumnIdentifiers('2-4', headers, { columnOffset: 0 })).toEqual([2, 3, 4]);
    expect(parseColumnIdentifiers('1,2:4', headers)).toEqual([0, 1, 2, 3]);
  });

  it('parses open-ended ranges', () => {
    expect(parseColumnIdentifiers(':3', headers)).toEqual([0, 1, 2]);
    expect(parseColumnIdentifiers('1,4:', headers)).toEqual([0, 3, 4, 5, 6]);
    expect(parseColumnIdentifiers('1:', headers)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('parses typed key-value pairs', () => {
    expect(
      parseList([
        ['enabled', 'True'],
        ['count', '3'],
        ['items', "['x', 2]"],
        ['label', 'plain'],
      ]),
    ).toEqual({
      enabled: true,
      count: 3,
      items: ['x', 2],
      label: 'plain',
    });
  });

  it('retains prototype-like keys as inert own properties', () => {
    const parsed = parseList([
      ['__proto__', "{'polluted': True}"],
      ['constructor', "'safe'"],
      ['nested', "{'__proto__': {'polluted': True}}"],
    ]);
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    expect(Object.hasOwn(parsed, '__proto__')).toBe(true);
    expect(parsed.__proto__).toEqual({ polluted: true });
    expect(parsed.constructor).toBe('safe');
    const nested = parsed.nested as Record<string, unknown>;
    expect(Object.hasOwn(nested, '__proto__')).toBe(true);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('parses numeric literal forms', () => {
    expect(
      parseList([
        ['fraction', '.5'],
        ['hex', '0x10'],
        ['binary', '0b101'],
        ['octal', '0o10'],
        ['trailing', '1.'],
      ]),
    ).toEqual({
      fraction: 0.5,
      hex: 16,
      binary: 5,
      octal: 8,
      trailing: 1,
    });
  });

  it('keeps arbitrary-size integers exact', () => {
    expect(
      parseList([
        ['safe', '9007199254740991'],
        ['positive', '9007199254740993'],
        ['negative', '-9007199254740993'],
        ['hex', '0x20000000000001'],
      ]),
    ).toEqual({
      safe: 9007199254740991,
      positive: 9007199254740993n,
      negative: -9007199254740993n,
      hex: 9007199254740993n,
    });
  });

  it('parses tuples, grouped signs, and strings', () => {
    expect(
      parseList([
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

  it('rejects malformed container syntax', () => {
    for (const literal of ['[1,,2]', '[1 2]', '[1, (2]']) {
      expect(() => parseList([['items', literal]])).toThrow(SyntaxError);
    }
  });

  it.each(['', ' '])('rejects empty literal source %#', (literal) => {
    expect(() => parseList([['value', literal]])).toThrow(SyntaxError);
  });

  it.each(['+', '1+', '1 2', 'if', 'lambda', '# comment', 'not'])(
    'rejects malformed standalone literal %#',
    (literal) => {
      expect(() => parseList([['value', literal]])).toThrow(SyntaxError);
    },
  );

  it.each(['01', '0x', '1_', '[1 if 2]', '{1::2}', '1,,2', 'pass', '1 + * 2', 'x=1'])(
    'propagates malformed literal syntax %#',
    (literal) => {
      expect(() => parseList([['value', literal]])).toThrow(SyntaxError);
    },
  );

  it('preserves valid unsupported expressions as strings', () => {
    expect(
      parseList([
        ['name', 'unknown'],
        ['nested', '[unknown]'],
        ['expression', '[1 + 2]'],
      ]),
    ).toEqual({
      name: 'unknown',
      nested: '[unknown]',
      expression: '[1 + 2]',
    });
  });
});
