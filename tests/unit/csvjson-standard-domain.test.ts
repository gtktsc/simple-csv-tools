import { describe, expect, it } from 'vitest';

import { bboxCoordinate, collectCoordinatePairs } from '@cli/commands/csvjson/geometry';
import {
  csvjsonPrimitive,
  jsonFloat,
  jsonStringify,
  serializeGeoJson,
} from '@cli/commands/csvjson/serialization';
import {
  inferColumnTypes,
  isOrderedJsonObject,
  isRawJson,
  jsonResult,
  orderedJsonObject,
  rawJson,
  rowToObject,
  setOrderedEntry,
  valueKeyString,
  withCsvjsonBom,
} from '@cli/commands/csvjson/standard';
import { validateCsvjsonArgs } from '@cli/commands/csvjson/validation';
import type { ColumnType, CsvjsonArgs } from '@csv-types/csvjson';
import { parseJson } from '@helpers/json-values';

const args = (overrides: Partial<CsvjsonArgs> = {}): CsvjsonArgs => ({
  _: [],
  ...overrides,
});

describe('csvjson standard values', () => {
  it('converts missing, null, no-inference, and text cells', () => {
    expect(rowToObject(['a', 'b'], ['x'], args({ noInference: true }), ['text', 'text'])).toEqual({
      a: 'x',
      b: null,
    });
    expect(rowToObject(['a'], ['NA'], args({ nullValue: ['NA'] }), ['text'])).toEqual({ a: null });
    expect(
      rowToObject(['a'], ['NA'], args({ stream: true, noInference: true, snifflimit: 0 }), [
        'text',
      ]),
    ).toEqual({ a: 'NA' });
    expect(rowToObject(['a'], ['001'], args({ noInference: true }), ['text'])).toEqual({
      a: '001',
    });
    expect(rowToObject(['a'], ['hello'], args(), ['text'])).toEqual({ a: 'hello' });
  });

  it('converts boolean, duration, date, and datetime cells', () => {
    const object = rowToObject(
      ['yes', 'no', 'empty', 'duration', 'date', 'datetime'],
      ['True', 'False', ',,', '1:30', '2024-01-02', '2024-01-02 03:04:05'],
      args(),
      ['boolean', 'boolean', 'boolean', 'timedelta', 'date', 'datetime'],
    );
    expect(isRawJson(object.yes)).toBe(true);
    expect(isRawJson(object.no)).toBe(true);
    expect(object.empty).toBeNull();
    expect(object.duration).toBe('0:01:30');
    expect(object.date).toBe('2024-01-02');
    expect(object.datetime).toBe('2024-01-02T03:04:05');
  });

  it('preserves numeric JSON tokens and stable object keys', () => {
    const headers = [
      'integer',
      'negativeZero',
      'zeroPower',
      'positivePower',
      'tiny',
      'decimal',
      'leading',
    ];
    const values = ['100', '-0', '1e0', '1e3', '1e-7', '.125', '001.2300'];
    const object = rowToObject(
      headers,
      values,
      args(),
      headers.map((): ColumnType => 'number'),
    );
    expect(headers.map((header) => valueKeyString(object[header]))).toEqual([
      '1E+2',
      '-0',
      '1',
      '1E+3',
      '1E-7',
      '0.125',
      '1.23',
    ]);
    expect(valueKeyString(undefined)).toBe('None');
    expect(valueKeyString(null)).toBe('None');
    expect(valueKeyString('x')).toBe('x');
    expect(valueKeyString(rowToObject(['value'], ['Infinity'], args(), ['number']).value)).toBe(
      'Infinity',
    );
  });

  it('infers or disables column types', () => {
    expect(inferColumnTypes(['a', 'b'], [['1', 'True']], args({ noInference: true }))).toEqual([
      'text',
      'text',
    ]);
    expect(inferColumnTypes(['a', 'b'], [['2', 'True']], args())).toEqual(['number', 'boolean']);
  });

  it('brands raw and ordered values and updates duplicate entries in place', () => {
    const raw = rawJson('1.0', '1.0');
    expect(isRawJson(raw)).toBe(true);
    expect(isRawJson({ __simpleCsvToolsRawJson: '1.0', keyString: '1.0' })).toBe(false);
    expect(isRawJson(null)).toBe(false);

    const entries: Array<[string, unknown]> = [];
    const indexes = new Map<string, number>();
    setOrderedEntry(entries, indexes, 'a', 1);
    setOrderedEntry(entries, indexes, 'b', 2);
    setOrderedEntry(entries, indexes, 'a', 3);
    expect(entries).toEqual([
      ['a', 3],
      ['b', 2],
    ]);
    const ordered = orderedJsonObject(entries);
    expect(isOrderedJsonObject(ordered)).toBe(true);
    expect(isOrderedJsonObject({ __simpleCsvToolsOrderedObject: entries })).toBe(false);
    expect(isOrderedJsonObject(null)).toBe(false);
  });

  it('formats JSON results and optional BOMs', () => {
    expect(jsonResult({ a: 1 }, args(), 'warning')).toEqual({
      exitCode: 0,
      stdout: '{"a": 1}',
      stderr: 'warning',
    });
    expect(jsonResult([1], args({ indent: 2, addBom: true })).stdout).toBe('\uFEFF[\n  1\n]');
    expect(withCsvjsonBom('x', args())).toBe('x');
    expect(withCsvjsonBom('x', args({ addBom: true }))).toBe('\uFEFFx');
  });
});

describe('csvjson serialization', () => {
  it('serializes primitives, raw numbers, exact JSON numbers, and unsupported values', () => {
    const exact = (parseJson('[1.2300]', { preserveNumberText: true }) as unknown[])[0];
    expect(csvjsonPrimitive(undefined)).toBeNull();
    expect(csvjsonPrimitive(null)).toBeNull();
    expect(csvjsonPrimitive(rawJson('1.0', '1.0'))).toBe('1.0');
    expect(csvjsonPrimitive(true)).toBe(true);
    expect(jsonFloat(1.5)).toEqual(rawJson('1.5', '1.5'));
    expect(jsonStringify(null)).toBe('null');
    expect(jsonStringify(false)).toBe('false');
    expect(jsonStringify('x')).toBe('"x"');
    expect(jsonStringify(1.5)).toBe('1.5');
    expect(jsonStringify(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(jsonStringify(rawJson('1.0', '1.0'))).toBe('1.0');
    expect(jsonStringify(exact)).toBe('1.23');
    expect(jsonStringify(undefined)).toBe('null');
    expect(jsonStringify(Symbol.for('x'))).toBe('null');
  });

  it('serializes compact arrays, objects, and ordered objects', () => {
    expect(jsonStringify([])).toBe('[]');
    expect(jsonStringify([1, null, 'x'])).toBe('[1, null, "x"]');
    expect(jsonStringify({})).toBe('{}');
    expect(jsonStringify({ a: 1, b: [true] })).toBe('{"a": 1, "b": [true]}');
    expect(jsonStringify(orderedJsonObject([]))).toBe('{}');
    expect(
      jsonStringify(
        orderedJsonObject([
          ['b', 2],
          ['a', 1],
        ]),
      ),
    ).toBe('{"b": 2, "a": 1}');
  });

  it('serializes indented empty and populated containers at safe indentation widths', () => {
    expect(jsonStringify([], 2)).toBe('[]');
    expect(jsonStringify({}, 2)).toBe('{}');
    expect(jsonStringify(orderedJsonObject([]), 2)).toBe('{}');
    expect(jsonStringify([1, { a: true }], 2)).toContain('\n  1,\n  {\n    "a": true');
    expect(jsonStringify(orderedJsonObject([['a', [1]]]), -1)).toBe('{\n"a": [\n1\n]\n}');
    expect(jsonStringify(Symbol.for('x'), 2)).toBe('null');
  });

  it('reports successful GeoJSON serialization when no duration marker exists', () => {
    expect(serializeGeoJson({ type: 'Point', coordinates: [1, 2] }, undefined)).toEqual({
      kind: 'success',
      text: '{"type": "Point", "coordinates": [1, 2]}',
    });
  });
});

describe('csvjson geometry primitives', () => {
  it('handles non-containers, native coordinates, and empty bounds', () => {
    expect(collectCoordinatePairs('not coordinates')).toEqual([]);
    expect(collectCoordinatePairs([1, 2])).toEqual([
      [
        { value: 1, json: 1 },
        { value: 2, json: 2 },
      ],
    ]);
    expect(bboxCoordinate([], 0, 'min')).toBeNull();
  });
});

describe('csvjson argument validation', () => {
  it.each([
    [{ lat: 'lat' }, '--lon is required'],
    [{ lon: 'lon' }, '--lat is required'],
    [{ crs: 'EPSG:4326' }, '--crs is only allowed'],
    [{ type: 'kind' }, '--type is only allowed'],
    [{ geometry: 'shape' }, '--geometry is only allowed'],
    [{ key: 'id', stream: true }, '--key is only allowed'],
  ] satisfies Array<[Partial<CsvjsonArgs>, string]>)('rejects %j', (options, message) => {
    const result = validateCsvjsonArgs(args(options));
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result?.stderr).toContain(message);
  });

  it('accepts complete GeoJSON selectors and ordinary key output', () => {
    expect(validateCsvjsonArgs(args({ lat: 'lat', lon: 'lon', crs: 'EPSG:4326' }))).toBeUndefined();
    expect(validateCsvjsonArgs(args({ key: 'id' }))).toBeUndefined();
  });
});
