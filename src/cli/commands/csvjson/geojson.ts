import {
  bboxCoordinate,
  collectCoordinatePairs,
  parseGeoJsonGeometry,
} from '@cli/commands/csvjson/geometry';
import { csvjsonPrimitive, jsonFloat, serializeGeoJson } from '@cli/commands/csvjson/serialization';
import { withCsvjsonBom } from '@cli/commands/csvjson/standard';
import { geoJsonTimeDeltaValues, isRawJson } from '@cli/commands/csvjson/values';
import { asErrorMessage } from '@cli/errors';
import type { CliResult } from '@cli/run';
import type {
  ColumnType,
  CsvjsonArgs,
  CsvjsonValue,
  GeoJsonTimeDelta,
  JsonObject,
} from '@csv-types/csvjson';
import { isJsonObject, jsonGet } from '@helpers/json-values';
import { stringRepr } from '@helpers/value-repr';
import {
  isDigitString,
  parseNumericFloat,
  parseNumericInteger,
} from '@services/inference/number-format';
import { parseTimeDeltaMicroseconds } from '@services/inference/typed';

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
 * Serialization failures retain the valid prefix produced before the unsupported value.
 *
 * @param {JsonObject[]} objects - Converted CSV rows.
 * @param {CsvjsonArgs} args - Geometry selectors and output options.
 * @param {readonly string[]} headers - Normalized column names.
 * @param {readonly ColumnType[]} columnTypes - Inferred category for every header.
 * @param {string} stderr - Diagnostics accumulated during input parsing.
 * @returns {CliResult} GeoJSON output, diagnostics, and exit status.
 */
export const geoJsonResult = (
  objects: JsonObject[],
  args: CsvjsonArgs,
  headers: readonly string[],
  columnTypes: readonly ColumnType[],
  stderr = '',
): CliResult => {
  const selectors = resolveGeoJsonSelectors(args, headers);
  const columnTypeByName = new Map(headers.map((header, index) => [header, columnTypes[index]]));

  if (args.stream) {
    let stdout = '';
    for (const object of objects) {
      try {
        const serialized = serializeGeoJson(
          geoJsonFeature(object, selectors, columnTypeByName),
          args.indent,
        );
        if (serialized.kind === 'error') {
          return {
            exitCode: 1,
            stdout: withCsvjsonBom(`${stdout}${serialized.partial}`, args),
            stderr: `${stderr}${serialized.message}\n`,
          };
        }
        stdout += `${serialized.text}\n`;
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

  const features = objects.map((object) => geoJsonFeature(object, selectors, columnTypeByName));

  const collection: Record<string, unknown> = {
    type: 'FeatureCollection',
  };

  if (!args.noBbox && args.bbox !== false && features.length === 0) {
    collection.bbox = [null, null, null, null];
  } else if (!args.noBbox && args.bbox !== false) {
    const numericCoordinates = features.flatMap((feature) => {
      if (feature.geometry === null || feature.geometry === undefined) {
        throw new Error("TypeError: argument of type 'NoneType' is not a container or iterable");
      }
      return collectCoordinatePairs(
        isJsonObject(feature.geometry) ? jsonGet(feature.geometry, 'coordinates') : undefined,
      );
    });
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

  const serialized = serializeGeoJson(collection, args.indent);
  if (serialized.kind === 'error') {
    return {
      exitCode: 1,
      stdout: withCsvjsonBom(serialized.partial, args),
      stderr: `${stderr}${serialized.message}\n`,
    };
  }
  return {
    exitCode: 0,
    stdout: withCsvjsonBom(serialized.text, args),
    stderr,
  };
};

const geoJsonFeature = (
  object: JsonObject,
  selectors: GeoJsonSelectors,
  columnTypeByName: ReadonlyMap<string, ColumnType>,
): Record<string, unknown> => {
  const properties = Object.fromEntries(
    Object.entries(object)
      .filter(
        ([key, value]) =>
          key !== selectors.lon &&
          key !== selectors.lat &&
          key !== selectors.key &&
          key !== selectors.type &&
          key !== selectors.geometry &&
          geoJsonValueIsTruthy(value, columnTypeByName.get(key)),
      )
      .map(([key, value]) => [key, geoJsonPropertyValue(value, columnTypeByName.get(key))]),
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
    feature.id = geoJsonIdValue(idValue, columnTypeByName.get(key));
  }

  feature.geometry = geoJsonGeometry(object, selectors, columnTypeByName);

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

const geoJsonIdValue = (
  value: Exclude<CsvjsonValue, null>,
  columnType: ColumnType | undefined,
): unknown => {
  if (columnType === 'timedelta') {
    return geoJsonTimeDelta(value as string);
  }
  if (isRawJson(value)) {
    return value.__simpleCsvToolsRawJson === 'true' || value.__simpleCsvToolsRawJson === 'false'
      ? value
      : value.keyString;
  }
  return value;
};

const geoJsonPropertyValue = (value: CsvjsonValue, columnType: ColumnType | undefined): unknown => {
  if (columnType === 'timedelta') {
    return geoJsonTimeDelta(value as string);
  }
  if (!isRawJson(value)) {
    return value;
  }
  return value.__simpleCsvToolsRawJson === 'true' || value.__simpleCsvToolsRawJson === 'false'
    ? value
    : value.keyString;
};

const geoJsonTimeDelta = (value: string): GeoJsonTimeDelta => {
  const timeDelta = {
    __simpleCsvToolsGeoJsonTimeDelta: timeDeltaRepr(parseTimeDeltaMicroseconds(value) as bigint),
  };
  geoJsonTimeDeltaValues.add(timeDelta);
  return timeDelta;
};

const timeDeltaRepr = (totalMicroseconds: bigint): string => {
  const microsecondsPerSecond = 1_000_000n;
  const microsecondsPerDay = 86_400n * microsecondsPerSecond;
  let days = totalMicroseconds / microsecondsPerDay;
  if (totalMicroseconds < 0n && totalMicroseconds % microsecondsPerDay !== 0n) {
    days -= 1n;
  }
  let remainder = totalMicroseconds - days * microsecondsPerDay;
  const wholeSeconds = remainder / microsecondsPerSecond;
  remainder -= wholeSeconds * microsecondsPerSecond;
  const parts: string[] = [];
  if (days !== 0n) parts.push(`days=${days}`);
  if (wholeSeconds !== 0n) parts.push(`seconds=${wholeSeconds}`);
  if (remainder !== 0n) parts.push(`microseconds=${remainder}`);
  return parts.length === 0 ? 'datetime.timedelta(0)' : `datetime.timedelta(${parts.join(', ')})`;
};

const geoJsonValueIsTruthy = (value: CsvjsonValue, columnType: ColumnType | undefined): boolean => {
  if (value === null) {
    return false;
  }
  if (columnType === 'timedelta') {
    return parseTimeDeltaMicroseconds(value as string) !== 0n;
  }
  if (isRawJson(value)) {
    if (value.__simpleCsvToolsRawJson === 'true' || value.__simpleCsvToolsRawJson === 'false') {
      return value.__simpleCsvToolsRawJson === 'true';
    }
    const numericValue = Number(value.keyString);
    return Number.isNaN(numericValue) ? value.keyString.length > 0 : numericValue !== 0;
  }
  if (typeof value === 'number') {
    return value !== 0;
  }
  return Boolean(value);
};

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

  const offset = args.zero ? 1 : 0;
  const columnIndex = numericSelector - offset;
  if (columnIndex < 0) {
    throw new Error(`ColumnIdentifierError: Column ${selector} is invalid. Columns are 1-based.`);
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

const geoJsonGeometry = (
  object: JsonObject,
  selectors: GeoJsonSelectors,
  columnTypeByName: ReadonlyMap<string, ColumnType>,
): unknown => {
  if (selectors.geometry) {
    if (columnTypeByName.get(selectors.geometry) === 'timedelta') {
      throw new Error('TypeError: the JSON object must be str, bytes or bytearray, not timedelta');
    }
    const rawGeometry = csvjsonPrimitive(object[selectors.geometry]);
    if (rawGeometry === null || rawGeometry === '') {
      throw new Error('TypeError: the JSON object must be str, bytes or bytearray, not NoneType');
    }
    return parseGeoJsonGeometry(String(rawGeometry));
  }

  if (
    columnTypeByName.get(selectors.lon ?? '') === 'timedelta' ||
    columnTypeByName.get(selectors.lat ?? '') === 'timedelta'
  ) {
    throw new Error(
      "TypeError: float() argument must be a string or a real number, not 'datetime.timedelta'",
    );
  }
  const rawLon = geoJsonCoordinateValue(object, selectors.lon);
  const rawLat = geoJsonCoordinateValue(object, selectors.lat);
  const lon = geoJsonCoordinate(rawLon);
  if (lon === undefined) {
    return null;
  }
  const lat = geoJsonCoordinate(rawLat);
  if (lat === undefined || lon === 0 || lat === 0) {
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
  if (
    isRawJson(value) &&
    (value.__simpleCsvToolsRawJson === 'true' || value.__simpleCsvToolsRawJson === 'false')
  ) {
    return value.__simpleCsvToolsRawJson === 'true';
  }
  return csvjsonPrimitive(value);
};

/**
 * Converts a JSON cell to a finite GeoJSON coordinate when numeric.
 *
 * @param {string | number | boolean | null} value - Converted CSV cell.
 * @returns {number | undefined} Numeric coordinate, or undefined for non-numeric input.
 */
export const geoJsonCoordinate = (value: string | number | boolean | null): number | undefined => {
  if (value === null) {
    throw new Error(
      "TypeError: float() argument must be a string or a real number, not 'NoneType'",
    );
  }

  if (typeof value === 'string') {
    return parseNumericFloat(value);
  }
  return Number(value);
};

export { isGeoJsonTimeDelta } from './values.js';
