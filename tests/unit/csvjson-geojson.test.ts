import { describe, expect, it } from 'vitest';

import {
  geoJsonCoordinate,
  geoJsonResult,
  resolveGeoJsonSelectorIndex,
} from '@cli/commands/csvjson/geojson';
import { rawJson } from '@cli/commands/csvjson/standard';
import type { ColumnType, CsvjsonArgs, JsonObject } from '@csv-types/csvjson';

const result = (
  objects: JsonObject[],
  args: Partial<CsvjsonArgs>,
  headers: string[],
  columnTypes: ColumnType[],
) => geoJsonResult(objects, csvjsonArgs(args), headers, columnTypes);

const csvjsonArgs = (overrides: Partial<CsvjsonArgs> = {}): CsvjsonArgs => ({
  _: [],
  ...overrides,
});

describe('csvjson GeoJSON domain', () => {
  it('resolves names and one-based or zero-based numeric selectors', () => {
    const headers = ['lat', 'lon'];
    expect(resolveGeoJsonSelectorIndex(undefined, headers, csvjsonArgs())).toBeUndefined();
    expect(resolveGeoJsonSelectorIndex('lat', headers, csvjsonArgs())).toBe(0);
    expect(resolveGeoJsonSelectorIndex('0', headers, csvjsonArgs())).toBe(0);
    expect(resolveGeoJsonSelectorIndex('1', headers, csvjsonArgs())).toBe(1);
    expect(resolveGeoJsonSelectorIndex('1', headers, csvjsonArgs({ zero: true }))).toBe(0);
    expect(() => resolveGeoJsonSelectorIndex('missing', headers, csvjsonArgs())).toThrow(
      "ColumnIdentifierError: Column 'missing' is invalid",
    );
    expect(() => resolveGeoJsonSelectorIndex('0', headers, csvjsonArgs({ zero: true }))).toThrow(
      'Columns are 1-based',
    );
    expect(() => resolveGeoJsonSelectorIndex('-1', headers, csvjsonArgs())).toThrow(
      'Columns are 1-based',
    );
    expect(() => resolveGeoJsonSelectorIndex('2', headers, csvjsonArgs())).toThrow(
      "The last column is 'lon' at index 1",
    );
    expect(() => resolveGeoJsonSelectorIndex('2', ['only'], csvjsonArgs({ zero: true }))).toThrow(
      "The last column is 'only' at index 1",
    );
  });

  it('normalizes coordinate primitives', () => {
    expect(geoJsonCoordinate('1.25')).toBe(1.25);
    expect(geoJsonCoordinate('not-a-number')).toBeUndefined();
    expect(geoJsonCoordinate(3)).toBe(3);
    expect(geoJsonCoordinate(true)).toBe(1);
    expect(geoJsonCoordinate(false)).toBe(0);
    expect(() => geoJsonCoordinate(null)).toThrow("not 'NoneType'");
  });

  it('builds an empty collection with default bounds and optional CRS', () => {
    expect(result([], {}, [], [])).toEqual({
      exitCode: 0,
      stdout: '{"type": "FeatureCollection", "bbox": [null, null, null, null], "features": []}',
      stderr: '',
    });
    expect(result([], { noBbox: true, crs: 'EPSG:4326' }, [], []).stdout).toContain(
      '"name": "EPSG:4326"',
    );
    expect(result([], { bbox: false }, [], []).stdout).not.toContain('"bbox"');
  });

  it('emits successful newline-delimited GeoJSON', () => {
    expect(
      result(
        [{ lat: 1, lon: 2 }],
        { stream: true, noBbox: true, lat: 'lat', lon: 'lon' },
        ['lat', 'lon'],
        ['number', 'number'],
      ),
    ).toEqual({
      exitCode: 0,
      stdout:
        '{"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [2.0, 1.0]}}\n',
      stderr: '',
    });
  });

  it('builds point features, ids, bounds, and truthy properties', () => {
    const objects: JsonObject[] = [
      {
        id: rawJson('1.0', '1.0'),
        lat: rawJson('52.2', '52.2'),
        lon: rawJson('21.0', '21.0'),
        enabled: rawJson('true', 'True'),
        disabled: rawJson('false', 'False'),
        zero: rawJson('0.0', '0.0'),
        count: 2,
        empty: '',
        missing: null,
      },
      {
        id: rawJson('2.0', '2.0'),
        lat: 50,
        lon: 19,
        enabled: rawJson('false', 'False'),
        disabled: rawJson('true', 'True'),
        zero: rawJson('3.0', '3.0'),
        count: 0,
        empty: 'kept',
        missing: null,
      },
    ];
    const headers = [
      'id',
      'lat',
      'lon',
      'enabled',
      'disabled',
      'zero',
      'count',
      'empty',
      'missing',
    ];
    const types: ColumnType[] = [
      'number',
      'number',
      'number',
      'boolean',
      'boolean',
      'number',
      'number',
      'text',
      'text',
    ];
    const output = result(objects, { key: 'id', lat: 'lat', lon: 'lon' }, headers, types);

    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"bbox": [19.0, 50.0, 21.0, 52.2]');
    expect(output.stdout).toContain('"id": "1.0"');
    expect(output.stdout).toContain('"enabled": true');
    expect(output.stdout).not.toContain('"disabled": false');
    expect(output.stdout).toContain('"empty": "kept"');
  });

  it('uses explicit nested geometry and computes its bounds', () => {
    const output = result(
      [
        {
          id: 'a',
          shape: '{"type":"LineString","coordinates":[[1.5,2],[3,4.25]]}',
        },
      ],
      { geometry: 'shape', key: 'id', indent: 2 },
      ['id', 'shape'],
      ['text', 'text'],
    );

    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"bbox": [\n    1.5,\n    2,\n    3,\n    4.25\n  ]');
    expect(output.stdout).toContain('"type": "LineString"');
  });

  it('accepts primitive explicit geometry and absent coordinate selectors', () => {
    const primitive = result(
      [{ shape: '"primitive"' }],
      { geometry: 'shape' },
      ['shape'],
      ['text'],
    );
    expect(primitive.stdout).toContain('"geometry": "primitive"');

    expect(() => result([{ value: 1 }], { noBbox: true }, ['value'], ['number'])).toThrow(
      "not 'NoneType'",
    );
  });

  it('returns null point geometry for absent, invalid, or zero coordinates', () => {
    for (const object of [
      { lat: 'invalid', lon: '1' },
      { lat: '1', lon: 'invalid' },
      { lat: '0', lon: '1' },
      { lat: '1', lon: '0' },
    ]) {
      const output = result(
        [object],
        { lat: 'lat', lon: 'lon', noBbox: true },
        ['lat', 'lon'],
        ['text', 'text'],
      );
      expect(output.stdout).toContain('"geometry": null');
    }
  });

  it('reports invalid explicit and typed geometry values', () => {
    expect(() => result([{ shape: null }], { geometry: 'shape' }, ['shape'], ['text'])).toThrow(
      'not NoneType',
    );
    expect(() =>
      result([{ shape: '1 day' }], { geometry: 'shape' }, ['shape'], ['timedelta']),
    ).toThrow('not timedelta');
    expect(() =>
      result(
        [{ lat: '1 day', lon: '2' }],
        { lat: 'lat', lon: 'lon' },
        ['lat', 'lon'],
        ['timedelta', 'number'],
      ),
    ).toThrow("not 'datetime.timedelta'");
  });

  it('normalizes stream row errors and timedelta serialization failures', () => {
    const streamError = result(
      [{ shape: '{"type":"Point","coordinates":[1,2]}' }, { shape: null }],
      { geometry: 'shape', stream: true },
      ['shape'],
      ['text'],
    );
    expect(streamError.exitCode).toBe(1);
    expect(streamError.stdout).toContain('"coordinates": [1, 2]');
    expect(streamError.stderr).toContain('not NoneType');

    const durationError = result(
      [{ duration: '-0.000001 seconds', lat: 1, lon: 2 }],
      { stream: true, noBbox: true, lat: 'lat', lon: 'lon' },
      ['duration', 'lat', 'lon'],
      ['timedelta', 'number', 'number'],
    );
    expect(durationError.exitCode).toBe(1);
    expect(durationError.stderr).toContain(
      'datetime.timedelta(days=-1, seconds=86399, microseconds=999999) is not JSON serializable',
    );

    const indentedDurationError = result(
      [{ duration: '1:00', lat: 1, lon: 2 }],
      { stream: true, indent: 2, noBbox: true, lat: 'lat', lon: 'lon' },
      ['duration', 'lat', 'lon'],
      ['timedelta', 'number', 'number'],
    );
    expect(indentedDurationError.stderr).toContain(
      'datetime.timedelta(seconds=60) is not JSON serializable',
    );
  });

  it('reports null geometry while computing collection bounds', () => {
    expect(() =>
      result(
        [{ lat: 'invalid', lon: '2' }],
        { lat: 'lat', lon: 'lon' },
        ['lat', 'lon'],
        ['text', 'text'],
      ),
    ).toThrow("NoneType' is not a container");
  });

  it('returns a collection serialization error for timedelta properties and ids', () => {
    const property = result(
      [{ duration: '1:00', lat: 1, lon: 2 }],
      { noBbox: true, lat: 'lat', lon: 'lon' },
      ['duration', 'lat', 'lon'],
      ['timedelta', 'number', 'number'],
    );
    expect(property.exitCode).toBe(1);
    expect(property.stderr).toContain('datetime.timedelta(seconds=60) is not JSON serializable');

    const id = result(
      [{ duration: '0:00', lat: 1, lon: 2 }],
      { noBbox: true, key: 'duration', lat: 'lat', lon: 'lon' },
      ['duration', 'lat', 'lon'],
      ['timedelta', 'number', 'number'],
    );
    expect(id.exitCode).toBe(1);
    expect(id.stderr).toContain('datetime.timedelta(0)');
  });

  it('preserves raw boolean ids and truthy nonnumeric raw properties', () => {
    const output = result(
      [
        {
          id: rawJson('true', 'True'),
          label: rawJson('NaN', 'NaN'),
          empty: rawJson('NaN', ''),
          lat: rawJson('true', 'True'),
          lon: rawJson('true', 'True'),
        },
      ],
      { noBbox: true, key: 'id', lat: 'lat', lon: 'lon' },
      ['id', 'label', 'empty', 'lat', 'lon'],
      ['boolean', 'number', 'number', 'boolean', 'boolean'],
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"id": true');
    expect(output.stdout).toContain('"label": "NaN"');
    expect(output.stdout).not.toContain('"empty"');
    expect(output.stdout).toContain('"coordinates": [1.0, 1.0]');
  });

  it('reports empty and single-header selector ranges', () => {
    expect(() => resolveGeoJsonSelectorIndex('1', [], csvjsonArgs())).toThrow(
      "The last column is '' at index -1",
    );
    expect(() => resolveGeoJsonSelectorIndex('missing', ['only'], csvjsonArgs())).toThrow(
      "Column names are: 'only',",
    );
  });

  it('rejects timedelta longitude independently from latitude', () => {
    expect(() =>
      result(
        [{ lat: '2', lon: '1 day' }],
        { lat: 'lat', lon: 'lon' },
        ['lat', 'lon'],
        ['number', 'timedelta'],
      ),
    ).toThrow("not 'datetime.timedelta'");
  });
});
