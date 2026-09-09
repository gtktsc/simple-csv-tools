import { describe, expect, it } from 'vitest';

import {
  csvCellText,
  isTruthy,
  jsonDumps,
  scalarText,
  typeName,
  valueRepr,
} from '@adapters/json-values';
import { parseJson } from '@helpers/json-values';

const numbers = parseJson('[12,-0,1.2300,1e10000]', { preserveNumberText: true }) as unknown[];

describe('JSON value compatibility formatting', () => {
  it('formats CSV cells across every scalar and container family', () => {
    expect(csvCellText(numbers[0])).toBe('12');
    expect(csvCellText(numbers[1])).toBe('0');
    expect(csvCellText(numbers[2])).toBe('1.23');
    expect(csvCellText(numbers[3])).toBe('inf');
    expect(csvCellText(null)).toBe('');
    expect(csvCellText(undefined)).toBe('');
    expect(csvCellText('text')).toBe('text');
    expect(csvCellText(true)).toBe('True');
    expect(csvCellText(false)).toBe('False');
    expect(csvCellText(Number.NaN)).toBe('nan');
    expect(csvCellText(Number.POSITIVE_INFINITY)).toBe('inf');
    expect(csvCellText(Number.NEGATIVE_INFINITY)).toBe('-inf');
    expect(csvCellText(1.5)).toBe('1.5');
    expect(csvCellText([1, 'x'])).toBe("[1, 'x']");
    expect(csvCellText({ a: 1 })).toBe("OrderedDict({'a': 1})");
    expect(csvCellText(2n)).toBe('2');
  });

  it('formats scalar text and default JavaScript values', () => {
    expect(scalarText(null)).toBe('None');
    expect(scalarText(undefined)).toBe('None');
    expect(scalarText(true)).toBe('True');
    expect(scalarText(false)).toBe('False');
    expect(scalarText(numbers[0])).toBe('12');
    expect(scalarText([null, 1])).toBe('[None, 1]');
    expect(scalarText({})).toBe('OrderedDict()');
    expect(scalarText('x')).toBe('x');
    expect(scalarText(Symbol.for('x'))).toBe('Symbol(x)');
    expect(scalarText(() => 1)).toContain('=> 1');
  });

  it('dumps Python-compatible JSON including non-finite and Unicode values', () => {
    expect(jsonDumps(numbers[2])).toBe('1.23');
    expect(jsonDumps(null)).toBe('null');
    expect(jsonDumps(true)).toBe('true');
    expect(jsonDumps('żółć')).toBe('"\\u017c\\u00f3\\u0142\\u0107"');
    expect(jsonDumps(Number.NaN)).toBe('NaN');
    expect(jsonDumps(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(jsonDumps(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
    expect(jsonDumps(1.5)).toBe('1.5');
    expect(jsonDumps([1, 'x'])).toBe('[1, "x"]');
    expect(jsonDumps({ a: 1, nested: [false] })).toBe('{"a": 1, "nested": [false]}');
    expect(jsonDumps(undefined)).toBe('null');
  });

  it('renders representations for every supported value', () => {
    expect(valueRepr(null)).toBe('None');
    expect(valueRepr(undefined)).toBe('None');
    expect(valueRepr("a'b")).toContain('a');
    expect(valueRepr(true)).toBe('True');
    expect(valueRepr(false)).toBe('False');
    expect(valueRepr(numbers[0])).toBe('12');
    expect(valueRepr(Number.NaN)).toBe('nan');
    expect(valueRepr([1, { a: false }])).toBe("[1, OrderedDict({'a': False})]");
    expect(valueRepr({})).toBe('OrderedDict()');
    expect(valueRepr(2n)).toBe('2');
    expect(valueRepr('\u{e0001}')).toBe("'\\U000e0001'");
  });

  it('matches Python truthiness across scalars, collections, and ordered objects', () => {
    for (const value of [null, undefined, false, '', [], 0, -0, new Map(), {}]) {
      expect(isTruthy(value)).toBe(false);
    }
    for (const value of [true, 'x', [0], 1, numbers[0], new Map([['a', 1]]), { a: 1 }, 2n]) {
      expect(isTruthy(value)).toBe(true);
    }
    expect(isTruthy(numbers[1])).toBe(false);
  });

  it('names Python-compatible runtime types', () => {
    expect(
      [null, undefined, true, 'x', numbers[0], numbers[2], 1, 1.5, [], {}, 2n].map(typeName),
    ).toEqual([
      'NoneType',
      'NoneType',
      'bool',
      'str',
      'int',
      'float',
      'int',
      'float',
      'list',
      'OrderedDict',
      'bigint',
    ]);
  });
});
