import {
  bboxCoordinate,
  collectCoordinatePairs,
  parseGeoJsonGeometry,
} from '@cli/commands/csvjson/geometry';
import { csvjsonPrimitive, jsonFloat, jsonStringify } from '@cli/commands/csvjson/serialization';
import { withCsvjsonBom } from '@cli/commands/csvjson/standard';
import { isRawJson } from '@cli/commands/csvjson/values';
import { asErrorMessage } from '@cli/errors';
import type { CliResult } from '@cli/run';
import type { CsvjsonArgs, CsvjsonValue, JsonObject, RawJson } from '@csv-types/csvjson';
import { isJsonObject, jsonGet } from '@helpers/json-values';
import { stringRepr } from '@helpers/value-repr';
import {
  isDigitString,
  parseNumericFloat,
  parseNumericInteger,
} from '@services/inference/number-format';

type GeoJsonSelectors = {
  lat?: string;
  lon?: string;
  type?: string;
  geometry?: string;
  key?: string;
};

/**
 * Converts inferred row objects to a GeoJSON feature collection or feature stream.
 *
 * @param {JsonObject[]} objects - Converted CSV rows.
 * @param {CsvjsonArgs} args - Geometry selectors and output options.
 * @param {readonly string[]} headers - Normalized column names.
 * @param {string} stderr - Diagnostics accumulated during input parsing.
 * @returns {CliResult} GeoJSON output, diagnostics, and exit status.
 */
export const geoJsonResult = (
  objects: JsonObject[],
  args: CsvjsonArgs,
  headers: readonly string[],
  stderr = '',
): CliResult => {
  const selectors = resolveGeoJsonSelectors(args, headers);
  if (args.stream) {
    let stdout = '';
    for (const object of objects) {
      try {
        stdout += `${jsonStringify(geoJsonFeature(object, selectors))}\n`;
      } catch (error) {
        return {
          exitCode: 1,
          stdout: withCsvjsonBom(stdout, args),
          stderr: `${stderr}${asErrorMessage(error)}\n`,
        };
      }
    }

    return {
      exitCode: 0,
      stdout: withCsvjsonBom(stdout, args),
      stderr,
    };
  }

  const features = objects.map((object) => geoJsonFeature(object, selectors));

  const collection: Record<string, unknown> = {
    type: 'FeatureCollection',
  };

  if (!args.noBbox && args.bbox !== false && features.length === 0) {
    collection.bbox = [null, null, null, null];
  } else if (!args.noBbox && args.bbox !== false) {
    const numericCoordinates = features.flatMap(({ geometry }) =>
      geometry === null
        ? []
        : collectCoordinatePairs(
            isJsonObject(geometry) ? jsonGet(geometry, 'coordinates') : undefined,
          ),
    );
    collection.bbox = [
      bboxCoordinate(numericCoordinates, 0, 'min'),
      bboxCoordinate(numericCoordinates, 1, 'min'),
      bboxCoordinate(numericCoordinates, 0, 'max'),
      bboxCoordinate(numericCoordinates, 1, 'max'),
    ];
  }

  collection.features = features;

  if (args.crs) {
    collection.crs = {
      type: 'name',
      properties: {
        name: args.crs,
      },
    };
  }

  return {
    exitCode: 0,
    stdout: withCsvjsonBom(jsonStringify(collection, args.indent), args),
    stderr,
  };
};

const geoJsonFeature = (
  object: JsonObject,
  selectors: GeoJsonSelectors,
): Record<string, unknown> => {
  const properties = Object.fromEntries(
    Object.entries(object).filter(
      ([key, value]) =>
        key !== selectors.lon &&
        key !== selectors.lat &&
        key !== selectors.key &&
        key !== selectors.type &&
        key !== selectors.geometry &&
        value !== null &&
        value !== '',
    ),
  );

  const feature: Record<string, unknown> = {
    type: 'Feature',
    properties,
  };

  const key = selectors.key;
  const idValue =
    key &&
    key !== selectors.lat &&
    key !== selectors.lon &&
    key !== selectors.type &&
    key !== selectors.geometry
      ? object[key]
      : undefined;
  if (key && idValue !== null && idValue !== undefined) {
    feature.id = geoJsonIdValue(idValue);
  }

  feature.geometry = geoJsonGeometry(object, selectors);

  return feature;
};

const resolveGeoJsonSelectors = (
  args: CsvjsonArgs,
  headers: readonly string[],
): GeoJsonSelectors => {
  return {
    lat: resolveGeoJsonSelector(args.lat, headers, args),
    lon: resolveGeoJsonSelector(args.lon, headers, args),
    type: resolveGeoJsonSelector(args.type, headers, args),
    geometry: resolveGeoJsonSelector(args.geometry, headers, args),
    key: resolveGeoJsonSelector(args.key, headers, args),
  };
};

/** An id stays text, such as `7`, because feature ids identify rows and are not measured. */
const geoJsonIdValue = (value: Exclude<CsvjsonValue, null>): unknown =>
  isRawJson(value) && !isRawBoolean(value) ? value.keyString : value;

const isRawBoolean = (value: RawJson): boolean =>
  value.__simpleCsvToolsRawJson === 'true' || value.__simpleCsvToolsRawJson === 'false';

const resolveGeoJsonSelector = (
  selector: string | undefined,
  headers: readonly string[],
  args: CsvjsonArgs,
): string | undefined => {
  const index = resolveGeoJsonSelectorIndex(selector, headers, args);
  return index === undefined ? undefined : headers[index];
};

/**
 * Resolves a GeoJSON column selector by name or numeric index.
 *
 * @param {string | undefined} selector - Header name or numeric selector.
 * @param {readonly string[]} headers - Available normalized headers.
 * @param {CsvjsonArgs} args - Options controlling zero-based indexing.
 * @returns {number | undefined} Resolved zero-based index, or undefined when omitted.
 */
export const resolveGeoJsonSelectorIndex = (
  selector: string | undefined,
  headers: readonly string[],
  args: CsvjsonArgs,
): number | undefined => {
  if (!selector) {
    return undefined;
  }
  if (!isDigitString(selector)) {
    const index = headers.indexOf(selector);
    if (index !== -1) {
      return index;
    }
  }
  const numericSelector = parseNumericInteger(selector);
  if (numericSelector === undefined) {
    throw new Error(
      `ColumnIdentifierError: Column '${selector}' is invalid. It is neither an integer nor a column name. Column names are: ${formatGeoJsonColumnNames(headers)}`,
    );
  }

  const offset = args.zero ? 0 : 1;
  const columnIndex = numericSelector - offset;
  if (columnIndex < 0) {
    throw new Error(
      `ColumnIdentifierError: Column ${selector} is invalid. Columns are ${offset}-based.`,
    );
  }
  if (columnIndex >= headers.length) {
    throw new Error(
      `ColumnIdentifierError: Column ${selector} is invalid. The last column is '${headers.at(-1) ?? ''}' at index ${headers.length - 1 + offset}.`,
    );
  }
  return columnIndex;
};

const formatGeoJsonColumnNames = (headers: readonly string[]): string => {
  const names = headers.map(stringRepr).join(', ');
  return headers.length === 1 ? `${names},` : names;
};

const geoJsonGeometry = (object: JsonObject, selectors: GeoJsonSelectors): unknown => {
  if (selectors.geometry) {
    const rawGeometry = csvjsonPrimitive(object[selectors.geometry]);
    if (rawGeometry === null || rawGeometry === '') return null;
    return parseGeoJsonGeometry(String(rawGeometry));
  }

  const rawLon = geoJsonCoordinateValue(object, selectors.lon);
  const rawLat = geoJsonCoordinateValue(object, selectors.lat);
  const lon = geoJsonCoordinate(rawLon);
  if (lon === undefined) {
    return null;
  }
  const lat = geoJsonCoordinate(rawLat);
  if (lat === undefined) {
    return null;
  }
  return {
    type: 'Point',
    coordinates: [jsonFloat(lon), jsonFloat(lat)],
  };
};

const geoJsonCoordinateValue = (
  object: JsonObject,
  selector: string | undefined,
): string | number | boolean | null => {
  const value = object[selector ?? ''];
  if (isRawJson(value) && isRawBoolean(value)) {
    return value.__simpleCsvToolsRawJson === 'true';
  }
  return csvjsonPrimitive(value);
};

/**
 * Converts a JSON cell to a finite GeoJSON coordinate when numeric.
 *
 * @param {string | number | boolean | null} value - Converted CSV cell.
 * @returns {number | undefined} Numeric coordinate, or undefined for missing and non-numeric input.
 */
export const geoJsonCoordinate = (value: string | number | boolean | null): number | undefined => {
  if (value === null) return undefined;
  const coordinate = typeof value === 'string' ? parseNumericFloat(value) : Number(value);
  return Number.isFinite(coordinate) ? coordinate : undefined;
};
