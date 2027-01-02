import { describe, expect, it } from 'vitest';

import {
  geoJsonCoordinate,
  geoJsonResult,
  resolveGeoJsonSelectorIndex,
} from '@cli/commands/csvjson/geojson';
import { rawJson } from '@cli/commands/csvjson/standard';
import type { CsvjsonArgs, JsonObject } from '@csv-types/csvjson';

const result = (objects: JsonObject[], args: Partial<CsvjsonArgs>, headers: string[]) =>
  geoJsonResult(objects, csvjsonArgs(args), headers);

const csvjsonArgs = (overrides: Partial<CsvjsonArgs> = {}): CsvjsonArgs => ({
  _: [],
  ...overrides,
});

describe('csvjson GeoJSON domain', () => {
  it('resolves names and one-based or zero-based numeric selectors', () => {
    const headers = ['lat', 'lon'];
    expect(resolveGeoJsonSelectorIndex(undefined, headers, csvjsonArgs())).toBeUndefined();
    expect(resolveGeoJsonSelectorIndex('lat', headers, csvjsonArgs())).toBe(0);
    expect(resolveGeoJsonSelectorIndex('1', headers, csvjsonArgs())).toBe(0);
    expect(resolveGeoJsonSelectorIndex('2', headers, csvjsonArgs())).toBe(1);
    expect(resolveGeoJsonSelectorIndex('0', headers, csvjsonArgs({ zero: true }))).toBe(0);
    expect(resolveGeoJsonSelectorIndex('1', headers, csvjsonArgs({ zero: true }))).toBe(1);
    expect(() => resolveGeoJsonSelectorIndex('missing', headers, csvjsonArgs())).toThrow(
      "ColumnIdentifierError: Column 'missing' is invalid",
    );
    expect(() => resolveGeoJsonSelectorIndex('0', headers, csvjsonArgs())).toThrow(
      'Column 0 is invalid. Columns are 1-based',
    );
    expect(() => resolveGeoJsonSelectorIndex('-1', headers, csvjsonArgs({ zero: true }))).toThrow(
      'Columns are 0-based',
    );
    expect(() => resolveGeoJsonSelectorIndex('3', headers, csvjsonArgs())).toThrow(
      "The last column is 'lon' at index 2",
    );
    expect(() => resolveGeoJsonSelectorIndex('1', ['only'], csvjsonArgs({ zero: true }))).toThrow(
      "The last column is 'only' at index 0",
    );
  });

  it('normalizes coordinate primitives', () => {
    expect(geoJsonCoordinate('1.25')).toBe(1.25);
    expect(geoJsonCoordinate('not-a-number')).toBeUndefined();
    expect(geoJsonCoordinate(3)).toBe(3);
    expect(geoJsonCoordinate(true)).toBe(1);
    expect(geoJsonCoordinate(false)).toBe(0);
    expect(geoJsonCoordinate(null)).toBeUndefined();
  });

  it('builds an empty collection with default bounds and optional CRS', () => {
    expect(result([], {}, [])).toEqual({
      exitCode: 0,
      stdout: '{"type": "FeatureCollection", "bbox": [null, null, null, null], "features": []}',
      stderr: '',
    });
    expect(result([], { noBbox: true, crs: 'EPSG:4326' }, []).stdout).toContain(
      '"name": "EPSG:4326"',
    );
    expect(result([], { bbox: false }, []).stdout).not.toContain('"bbox"');
  });

  it('emits successful newline-delimited GeoJSON', () => {
    expect(
      result([{ lat: 1, lon: 2 }], { stream: true, noBbox: true, lat: 'lat', lon: 'lon' }, [
        'lat',
        'lon',
      ]),
    ).toEqual({
      exitCode: 0,
      stdout:
        '{"type": "Feature", "properties": {}, "geometry": {"type": "Point", "coordinates": [2.0, 1.0]}}\n',
      stderr: '',
    });
  });

  it('builds point features, ids, bounds, and non-empty properties', () => {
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
    const output = result(objects, { key: 'id', lat: 'lat', lon: 'lon' }, headers);

    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"bbox": [19.0, 50.0, 21.0, 52.2]');
    expect(output.stdout).toContain('"id": "1.0"');
    expect(output.stdout).toContain('"enabled": true');
    expect(output.stdout).toContain('"disabled": false');
    expect(output.stdout).toContain('"zero": 0.0');
    expect(output.stdout.match(/"empty"/gu)).toHaveLength(1);
    expect(output.stdout).not.toContain('"missing"');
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
    );

    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"bbox": [\n    1.5,\n    2,\n    3,\n    4.25\n  ]');
    expect(output.stdout).toContain('"type": "LineString"');
  });

  it('accepts primitive explicit geometry and absent coordinate selectors', () => {
    const primitive = result([{ shape: '"primitive"' }], { geometry: 'shape' }, ['shape']);
    expect(primitive.stdout).toContain('"geometry": "primitive"');

    expect(result([{ value: 1 }], { noBbox: true }, ['value']).stdout).toContain(
      '"geometry": null',
    );
  });

  it('returns null point geometry only for absent or invalid coordinates', () => {
    for (const object of [
      { lat: 'invalid', lon: '1' },
      { lat: '1', lon: 'invalid' },
      { lat: null, lon: '1' },
      { lat: '1', lon: '' },
    ]) {
      const output = result([object], { lat: 'lat', lon: 'lon', noBbox: true }, ['lat', 'lon']);
      expect(output.stdout).toContain('"geometry": null');
    }
    const gulfOfGuinea = result(
      [{ lat: '0', lon: '0' }],
      { lat: 'lat', lon: 'lon', noBbox: true },
      ['lat', 'lon'],
    );
    expect(gulfOfGuinea.stdout).toContain('"coordinates": [0.0, 0.0]');
  });

  it('returns null geometry for empty shapes and coordinates that are not numbers', () => {
    for (const shape of [null, '']) {
      const empty = result([{ shape }], { geometry: 'shape' }, ['shape']);
      expect(empty.stdout).toContain('"geometry": null');
    }
    for (const coordinates of [
      { lat: '1 day', lon: '2' },
      { lat: '2', lon: '1 day' },
    ]) {
      const output = result([coordinates], { lat: 'lat', lon: 'lon' }, ['lat', 'lon']);
      expect(output.stdout).toContain('"geometry": null');
    }
  });

  it('keeps finished records when a later stream row fails', () => {
    const streamError = result(
      [{ shape: '{"type":"Point","coordinates":[1,2]}' }, { shape: '{' }],
      { geometry: 'shape', stream: true },
      ['shape'],
    );
    expect(streamError.exitCode).toBe(1);
    expect(streamError.stdout).toContain('"coordinates": [1, 2]');
    expect(streamError.stderr).not.toBe('');
  });

  it('leaves null geometry out of the collection bounds', () => {
    const output = result(
      [
        { lat: 'invalid', lon: '2' },
        { lat: '3', lon: '4' },
      ],
      { lat: 'lat', lon: 'lon' },
      ['lat', 'lon'],
    );
    expect(output.stdout).toContain('"bbox": [4.0, 3.0, 4.0, 3.0]');
  });

  it('writes durations as text like the plain JSON output', () => {
    const output = result(
      [{ duration: '0:01:00', lat: 1, lon: 2 }],
      { noBbox: true, key: 'duration', lat: 'lat', lon: 'lon' },
      ['duration', 'lat', 'lon'],
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"id": "0:01:00"');
  });

  it('writes boolean ids and numeric properties with their type', () => {
    const output = result(
      [
        {
          id: rawJson('true', 'True'),
          label: rawJson('5.0', '5'),
          lat: rawJson('true', 'True'),
          lon: rawJson('true', 'True'),
        },
      ],
      { noBbox: true, key: 'id', lat: 'lat', lon: 'lon' },
      ['id', 'label', 'lat', 'lon'],
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toContain('"id": true');
    expect(output.stdout).toContain('"label": 5.0');
    expect(output.stdout).toContain('"coordinates": [1.0, 1.0]');
  });

  it('reports empty and single-header selector ranges', () => {
    expect(() => resolveGeoJsonSelectorIndex('1', [], csvjsonArgs())).toThrow(
      "Column 1 is invalid. The last column is '' at index 0",
    );
    expect(() => resolveGeoJsonSelectorIndex('missing', ['only'], csvjsonArgs())).toThrow(
      "Column names are: 'only',",
    );
  });
});
