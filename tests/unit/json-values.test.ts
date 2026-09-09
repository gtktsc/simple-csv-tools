import { describe, expect, it, vi } from 'vitest';

import {
  isJsonNumber,
  isJsonObject,
  jsonEntries,
  jsonGet,
  jsonHas,
  type JsonNumber,
  jsonNumberText,
  parseJson,
} from '@helpers/json-values';

import { throwValue } from './test-values.js';

const asRecord = (value: unknown): Record<string, unknown> => {
  expect(value).toBeTypeOf('object');
  expect(value).not.toBeNull();
  expect(Array.isArray(value)).toBe(false);
  return value as Record<string, unknown>;
};

const asNumber = (value: unknown): JsonNumber => {
  expect(isJsonNumber(value)).toBe(true);
  return value as JsonNumber;
};

describe('JSON value compatibility', () => {
  it('parses JSON values and non-finite constants', () => {
    const parsed = asRecord(parseJson('{"rows":[null,true,false,"NaN",NaN,Infinity,-Infinity]}'));
    const rows = parsed.rows as unknown[];

    expect(rows.slice(0, 4)).toEqual([null, true, false, 'NaN']);
    expect(Number.isNaN(rows[4])).toBe(true);
    expect(rows[5]).toBe(Infinity);
    expect(rows[6]).toBe(-Infinity);
  });

  it('does not collide with former fixed sentinel strings', () => {
    const sentinels = [
      '__simpleCsvTools_json_nan__',
      '__simpleCsvTools_json_infinity__',
      '__simpleCsvTools_json_negative_infinity__',
      '__simpleCsvTools_json_number__:12',
    ];

    expect(parseJson(JSON.stringify(sentinels), { preserveNumberText: true })).toEqual(sentinels);
  });

  it('chooses markers that cannot collide with decoded user strings', () => {
    const marker = '\0simple-csv-tools-json-0:NaN';
    const parsed = parseJson(JSON.stringify([marker]).replace(']', ',NaN]')) as unknown[];

    expect(parsed[0]).toBe(marker);
    expect(Number.isNaN(parsed[1])).toBe(true);
  });

  it('preserves exact number text and brands only parser-created numbers', () => {
    const parsed = asRecord(
      parseJson(
        '{"integer":9007199254740993,"decimal":1.2300,"negativeZero":-0,"exponent":1e+4,"constant":NaN}',
        { preserveNumberText: true },
      ),
    );

    expect(asNumber(parsed.integer)).toMatchObject({
      __jsonNumber: '9007199254740993',
      value: 9007199254740992,
    });
    expect(asNumber(parsed.decimal)).toMatchObject({ __jsonNumber: '1.2300', value: 1.23 });
    expect(asNumber(parsed.negativeZero).__jsonNumber).toBe('-0');
    expect(Object.is(asNumber(parsed.negativeZero).value, -0)).toBe(true);
    expect(asNumber(parsed.exponent)).toMatchObject({ __jsonNumber: '1e+4', value: 10_000 });
    expect(jsonNumberText(asNumber(parsed.integer))).toBe('9007199254740993');
    expect(jsonNumberText(asNumber(parsed.decimal))).toBe('1.23');
    expect(jsonNumberText(asNumber(parsed.negativeZero))).toBe('0');
    expect(jsonNumberText(asNumber(parsed.exponent))).toBe('10000.0');
    expect(Number.isNaN(parsed.constant)).toBe(true);

    expect(isJsonNumber({ __jsonNumber: '12', value: 12 })).toBe(false);
    expect(isJsonNumber({ __jsonNumber: '12' })).toBe(false);
    expect(isJsonNumber(null)).toBe(false);
  });

  it('optionally preserves object order, __proto__, duplicate slots, and exact numbers', () => {
    const parsed = parseJson(
      '{"b":1,"1":2,"__proto__":"safe","nested":{"x":0,"x":{"2":3,"a":4}},"constant":NaN}',
      { preserveNumberText: true, preserveObjectOrder: true },
    );

    expect(isJsonObject(parsed)).toBe(true);
    if (!isJsonObject(parsed)) throw new Error('Expected ordered JSON object');
    expect(jsonEntries(parsed).map(([key]) => key)).toEqual([
      'b',
      '1',
      '__proto__',
      'nested',
      'constant',
    ]);
    expect(jsonGet(parsed, '__proto__')).toBe('safe');
    expect(jsonHas(parsed, 'toString')).toBe(false);
    expect(asNumber(jsonGet(parsed, 'b')).__jsonNumber).toBe('1');
    expect(Number.isNaN(jsonGet(parsed, 'constant'))).toBe(true);

    const nested = jsonGet(parsed, 'nested');
    expect(isJsonObject(nested)).toBe(true);
    if (!isJsonObject(nested)) throw new Error('Expected nested ordered JSON object');
    expect(jsonEntries(nested).map(([key]) => key)).toEqual(['x']);
    const duplicateValue = jsonGet(nested, 'x');
    expect(isJsonObject(duplicateValue)).toBe(true);
    if (!isJsonObject(duplicateValue)) throw new Error('Expected duplicate replacement object');
    expect(jsonEntries(duplicateValue).map(([key]) => key)).toEqual(['2', 'a']);
  });

  it('keeps record helpers compatible with plain JavaScript objects', () => {
    const plain = JSON.parse('{"__proto__":"safe","a":1}') as Record<string, unknown>;

    expect(isJsonObject(plain)).toBe(true);
    expect(jsonEntries(plain)).toEqual([
      ['__proto__', 'safe'],
      ['a', 1],
    ]);
    expect(jsonHas(plain, '__proto__')).toBe(true);
    expect(jsonGet(plain, '__proto__')).toBe('safe');
  });

  it('preserves ordered arrays, empty containers, whitespace, and native numbers', () => {
    const parsed = parseJson(' [ null, false, true, "escaped\\"string", 1, {}, [] ] ', {
      preserveObjectOrder: true,
    });

    expect(parsed).toEqual([null, false, true, 'escaped"string', 1, new Map(), []]);
  });

  it('matches constant-token boundaries without accepting constants as object keys', () => {
    expect(() => parseJson('{NaN:1}')).toThrow(
      'JSONDecodeError: Expecting property name enclosed in double quotes: line 1 column 2 (char 1)',
    );
    expect(() => parseJson('{"value":NaNx}')).toThrow(
      "JSONDecodeError: Expecting ',' delimiter: line 1 column 13 (char 12)",
    );
    expect(() => parseJson('NaNx')).toThrow(
      'JSONDecodeError: Extra data: line 1 column 4 (char 3)',
    );
    expect(() => parseJson('{"first":1,NaN:2}')).toThrow(
      'JSONDecodeError: Expecting property name enclosed in double quotes: line 1 column 12 (char 11)',
    );
  });

  it.each([
    ['[1 2]', "Expecting ',' delimiter: line 1 column 4 (char 3)"],
    ['{"a":1,}', 'Illegal trailing comma before end of object: line 1 column 7 (char 6)'],
    ['[1,]', 'Illegal trailing comma before end of array: line 1 column 3 (char 2)'],
    ['{"a" 1}', "Expecting ':' delimiter: line 1 column 6 (char 5)"],
    ['{"a":}', 'Expecting value: line 1 column 6 (char 5)'],
    ['1 2', 'Extra data: line 1 column 3 (char 2)'],
    ['{', 'Expecting property name enclosed in double quotes: line 1 column 2 (char 1)'],
    ['[', 'Expecting value: line 1 column 2 (char 1)'],
    ['[true false]', "Expecting ',' delimiter: line 1 column 7 (char 6)"],
    ['[1.]', "Expecting ',' delimiter: line 1 column 3 (char 2)"],
    ['[1e]', "Expecting ',' delimiter: line 1 column 3 (char 2)"],
    ['1.', 'Extra data: line 1 column 2 (char 1)'],
    ['[1e+]', "Expecting ',' delimiter: line 1 column 3 (char 2)"],
    ['[1.e]', "Expecting ',' delimiter: line 1 column 3 (char 2)"],
    ['-NaN', 'Expecting value: line 1 column 1 (char 0)'],
    ['+Infinity', 'Expecting value: line 1 column 1 (char 0)'],
    ['nul', 'Expecting value: line 1 column 1 (char 0)'],
    ['n-ull', 'Expecting value: line 1 column 1 (char 0)'],
    ['[tru]', 'Expecting value: line 1 column 2 (char 1)'],
    ['{"a": tru}', 'Expecting value: line 1 column 7 (char 6)'],
    ['[--1]', 'Expecting value: line 1 column 2 (char 1)'],
    ['[1,,2]', 'Expecting value: line 1 column 4 (char 3)'],
    ['[1,}2]', 'Expecting value: line 1 column 4 (char 3)'],
    ['{"a"::1}', 'Expecting value: line 1 column 6 (char 5)'],
    ['{"a":[1,,{"b":true}]}', 'Expecting value: line 1 column 9 (char 8)'],
    ['{"a":[1,{"b":t[rue}]}', 'Expecting value: line 1 column 14 (char 13)'],
    ['"\\x"', 'Invalid \\escape: line 1 column 2 (char 1)'],
    ['"a\nb"', 'Invalid control character at: line 1 column 3 (char 2)'],
    ['"\\u12"', 'Invalid \\uXXXX escape: line 1 column 3 (char 2)'],
    ['"\\uZZZZ"', 'Invalid \\uXXXX escape: line 1 column 3 (char 2)'],
    ['', 'Expecting value: line 1 column 1 (char 0)'],
    ['   ', 'Expecting value: line 1 column 4 (char 3)'],
    ['"abc', 'Unterminated string starting at: line 1 column 1 (char 0)'],
    ['["ok","a\\', 'Unterminated string starting at: line 1 column 7 (char 6)'],
    ['"a\\n', 'Unterminated string starting at: line 1 column 1 (char 0)'],
    ['["a\\"b", tru]', 'Expecting value: line 1 column 10 (char 9)'],
    ['["a\\"b",]', 'Illegal trailing comma before end of array: line 1 column 8 (char 7)'],
    ['{"a":1,   }', 'Illegal trailing comma before end of object: line 1 column 7 (char 6)'],
    ['[1,   ]', 'Illegal trailing comma before end of array: line 1 column 3 (char 2)'],
    ['["a\\"b",1.]', "Expecting ',' delimiter: line 1 column 10 (char 9)"],
  ])('normalizes %j diagnostics', (input, expected) => {
    expect(() => parseJson(input)).toThrow(`JSONDecodeError: ${expected}`);
    expect(() => parseJson(input, { preserveNumberText: true })).toThrow(
      `JSONDecodeError: ${expected}`,
    );
  });

  it('reports multiline positions with stable line and column numbering', () => {
    expect(() => parseJson('[\n  1\n  2\n]')).toThrow(
      "JSONDecodeError: Expecting ',' delimiter: line 3 column 3 (char 8)",
    );
  });

  it('keeps the native SyntaxError as the compatibility error cause', () => {
    try {
      parseJson('[');
      throw new Error('Expected parsing to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    }
  });

  it('preserves non-syntax failures from the native parser', () => {
    const failure = { source: 'JSON.parse' };
    const parse = vi.spyOn(JSON, 'parse').mockImplementation(() => throwValue(failure));
    try {
      parseJson('{}');
      throw new Error('Expected parsing to fail');
    } catch (error) {
      expect(error).toBe(failure);
    } finally {
      parse.mockRestore();
    }
  });
});
