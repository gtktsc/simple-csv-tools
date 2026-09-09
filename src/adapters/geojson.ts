import { GeoJsonConversionError } from '@adapters/errors';
import {
  csvCellText,
  isTruthy,
  jsonDumps,
  scalarText,
  typeName,
  valueRepr,
} from '@adapters/json-values';
import type { GeoJsonCsvCell, GeoJsonCsvRow } from '@csv-types/convert';
import {
  isJsonObject,
  jsonEntries,
  jsonGet,
  jsonHas,
  type JsonObject,
  parseJson,
} from '@helpers/json-values';
import { stringifyCsv } from '@services/parsing/csv';

/**
 * Convert a GeoJSON FeatureCollection into header-first CSV rows.
 * @param {unknown} value - Parsed GeoJSON candidate.
 * @returns {GeoJsonCsvRow[]} Header row followed by converted feature rows.
 */
export const geoJsonToRows = (value: unknown): GeoJsonCsvRow[] => {
  if (!isJsonObject(value)) {
    throw new GeoJsonConversionError(
      'TypeError: JSON document is not valid GeoJSON: Root element is not an object.',
    );
  }

  if (!jsonHas(value, 'type')) {
    throw new GeoJsonConversionError(
      'TypeError: JSON document is not valid GeoJSON: No top-level "type" key.',
    );
  }

  const rootType = jsonGet(value, 'type');
  if (rootType !== 'FeatureCollection') {
    throw new GeoJsonConversionError(
      `TypeError: Only GeoJSON with root FeatureCollection type is supported. Not ${scalarText(rootType)}`,
    );
  }

  if (!jsonHas(value, 'features')) {
    throw new GeoJsonConversionError(
      'TypeError: JSON document is not a valid FeatureCollection: No top-level "features" key.',
    );
  }

  const features = iterableFeatures(jsonGet(value, 'features'));
  const parsedFeatures = features.map(parseGeoJsonFeature);
  const propertyHeaders = [
    ...new Set(
      parsedFeatures.flatMap(({ properties }) => jsonEntries(properties).map(([key]) => key)),
    ),
  ];
  const headers = ['id', ...propertyHeaders, 'geojson', 'type', 'longitude', 'latitude'];
  const rows = parsedFeatures.map(
    ({ feature, properties, geometry, geometryType, coordinates }): GeoJsonCsvRow => {
      return [
        csvCellText(jsonGet(feature, 'id')),
        ...propertyHeaders.map((header) => geoJsonPropertyValue(jsonGet(properties, header))),
        geometry === undefined ? '' : jsonDumps(geometry),
        csvCellText(geometryType),
        csvCellText(coordinates[0]),
        csvCellText(coordinates[1]),
      ];
    },
  );

  return [headers, ...rows];
};

/**
 * Converts a GeoJSON `FeatureCollection` to CSV.
 * @param {unknown} value - Parsed GeoJSON candidate.
 * @returns {string} Serialized CSV text.
 */
export const geoJsonToCsv = (value: unknown): string => {
  return stringifyCsv(geoJsonToRows(value));
};

/**
 * Parses raw GeoJSON without losing source key order or integer precision.
 * @param {string} text - Raw GeoJSON document.
 * @returns {GeoJsonCsvRow[]} Header row followed by converted feature rows.
 */
export const geoJsonTextToRows = (text: string): GeoJsonCsvRow[] => {
  return geoJsonToRows(
    parseJson(text, {
      preserveNumberText: true,
      preserveObjectOrder: true,
    }),
  );
};

/**
 * Parses raw GeoJSON and returns CSV text.
 * @param {string} text - Raw GeoJSON document.
 * @returns {string} Serialized CSV text.
 */
export const geoJsonTextToCsv = (text: string): string => {
  return stringifyCsv(geoJsonTextToRows(text));
};

type ParsedGeoJsonFeature = {
  feature: JsonObject;
  properties: JsonObject;
  geometry: unknown;
  geometryType: unknown;
  coordinates: readonly unknown[];
};

const iterableFeatures = (value: unknown): unknown[] => {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') return Array.from(value);
  if (isJsonObject(value)) return jsonEntries(value).map(([key]) => key);
  throw new GeoJsonConversionError(`TypeError: '${typeName(value)}' object is not iterable`);
};

const parseGeoJsonFeature = (feature: unknown): ParsedGeoJsonFeature => {
  if (!isJsonObject(feature)) {
    throw new GeoJsonConversionError(
      `AttributeError: '${typeName(feature)}' object has no attribute 'get'`,
    );
  }

  const rawProperties = jsonHas(feature, 'properties') ? jsonGet(feature, 'properties') : {};
  if (!isJsonObject(rawProperties)) {
    throw new GeoJsonConversionError(
      `AttributeError: '${typeName(rawProperties)}' object has no attribute 'keys'`,
    );
  }
  if (!jsonHas(feature, 'geometry')) {
    throw new GeoJsonConversionError("KeyError: 'geometry'");
  }

  const geometry = jsonGet(feature, 'geometry');
  let geometryType: unknown;
  let coordinates: readonly unknown[] = [];
  if (isTruthy(geometry)) {
    if (!isJsonObject(geometry)) {
      throw new GeoJsonConversionError(
        `AttributeError: '${typeName(geometry)}' object has no attribute 'get'`,
      );
    }
    geometryType = jsonGet(geometry, 'type');
    if (geometryType === 'Point' && jsonHas(geometry, 'coordinates')) {
      coordinates = unpackPointCoordinates(jsonGet(geometry, 'coordinates'));
    }
  }

  return { feature, properties: rawProperties, geometry, geometryType, coordinates };
};

const unpackPointCoordinates = (value: unknown): readonly [unknown, unknown] => {
  let sliced: unknown[];
  if (Array.isArray(value)) {
    sliced = value.slice(0, 2);
  } else if (typeof value === 'string') {
    sliced = Array.from(value).slice(0, 2);
  } else if (isJsonObject(value)) {
    throw new GeoJsonConversionError('KeyError: slice(0, 2, None)');
  } else {
    throw new GeoJsonConversionError(`TypeError: '${typeName(value)}' object is not subscriptable`);
  }
  if (sliced.length !== 2) {
    throw new GeoJsonConversionError(
      `ValueError: not enough values to unpack (expected 2, got ${sliced.length})`,
    );
  }
  return [sliced[0], sliced[1]];
};

const geoJsonPropertyValue = (value: unknown): GeoJsonCsvCell => {
  if (isJsonObject(value)) {
    return jsonDumps(value);
  }
  if (Array.isArray(value)) {
    return valueRepr(value);
  }
  return csvCellText(value);
};
