import { isRawJson } from '@cli/commands/csvjson/values';
import type { GeoCoordinate } from '@csv-types/csvjson';
import { isJsonNumber, parseJson } from '@helpers/json-values';

/**
 * Parses geometry JSON while retaining numeric spelling and object entry order.
 *
 * @param {string} input - Geometry JSON from a CSV cell.
 * @returns {unknown} Parsed geometry with lossless numeric wrappers.
 */
export const parseGeoJsonGeometry = (input: string): unknown => {
  return parseJson(input, { preserveNumberText: true, preserveObjectOrder: true });
};

/**
 * Recursively collects longitude-latitude pairs from a GeoJSON coordinate tree.
 *
 * @param {unknown} value - Candidate coordinate or nested coordinate arrays.
 * @returns {Array<[GeoCoordinate, GeoCoordinate]>} Valid pairs in traversal order.
 */
export const collectCoordinatePairs = (value: unknown): Array<[GeoCoordinate, GeoCoordinate]> => {
  if (!Array.isArray(value)) {
    return [];
  }

  const lon = coordinateValue(value[0]);
  const lat = coordinateValue(value[1]);
  if (value.length <= 3 && lon !== undefined && lat !== undefined) {
    return [[lon, lat]];
  }

  return value.flatMap((child) => collectCoordinatePairs(child));
};

const coordinateValue = (value: unknown): GeoCoordinate | undefined => {
  if (typeof value === 'number') {
    return { value, json: value };
  }
  if (isRawJson(value)) {
    return { value: Number(value.keyString), json: value };
  }
  if (isJsonNumber(value)) {
    return { value: value.value, json: value };
  }
  return undefined;
};

/**
 * Selects one bounding-box extreme while preserving its original JSON token.
 *
 * @param {readonly (readonly [GeoCoordinate, GeoCoordinate])[]} pairs - Coordinate pairs to scan.
 * @param {0 | 1} index - Longitude or latitude tuple position.
 * @param {'min' | 'max'} mode - Extreme to select.
 * @returns {unknown} Original JSON representation of the extreme, or null when empty.
 */
export const bboxCoordinate = (
  pairs: readonly (readonly [GeoCoordinate, GeoCoordinate])[],
  index: 0 | 1,
  mode: 'min' | 'max',
): unknown => {
  const values = pairs.map((pair) => pair[index]);
  if (values.length === 0) {
    return null;
  }
  const selected = values.reduce((best, candidate) =>
    mode === 'min'
      ? candidate.value < best.value
        ? candidate
        : best
      : candidate.value > best.value
        ? candidate
        : best,
  );
  return selected.json;
};
