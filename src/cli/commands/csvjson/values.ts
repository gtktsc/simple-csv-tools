import type { GeoJsonTimeDelta, OrderedJsonObject, RawJson } from '@csv-types/csvjson';

/** Sentinel used to locate unsupported timedelta values in partially serialized GeoJSON. */
export const GEOJSON_TIMEDELTA_MARKER = '\u0000__simpleCsvTools_timedelta__\u0000';

/** Identity registry for trusted raw JSON token wrappers. */
export const rawJsonValues = new WeakSet();

/** Identity registry for timedelta values that GeoJSON cannot serialize. */
export const geoJsonTimeDeltaValues = new WeakSet();

/** Identity registry for objects whose original key order must be retained. */
export const orderedJsonObjects = new WeakSet();

/**
 * Brands a JSON token so serialization can retain its exact source representation.
 *
 * @param {string} __simpleCsvToolsRawJson - Token text emitted verbatim.
 * @param {string} keyString - Canonical string used by keyed output.
 * @returns {RawJson} Identity-branded raw token wrapper.
 */
export const rawJson = (__simpleCsvToolsRawJson: string, keyString: string): RawJson => {
  const value = {
    __simpleCsvToolsRawJson,
    keyString,
  };
  rawJsonValues.add(value);
  return value;
};

/**
 * Checks whether a value was created by the trusted raw-token factory.
 *
 * @param {unknown} value - Candidate value.
 * @returns {value is RawJson} Whether identity branding proves raw-token semantics.
 */
export const isRawJson = (value: unknown): value is RawJson => {
  return typeof value === 'object' && value !== null && rawJsonValues.has(value);
};

/**
 * Brands ordered key-value entries for serialization without object-key reordering.
 *
 * @param {Array<[string, unknown]>} __simpleCsvToolsOrderedObject - Mutable entries in emission order.
 * @returns {OrderedJsonObject} Identity-branded ordered object wrapper.
 */
export const orderedJsonObject = (
  __simpleCsvToolsOrderedObject: Array<[string, unknown]>,
): OrderedJsonObject => {
  const value = { __simpleCsvToolsOrderedObject };
  orderedJsonObjects.add(value);
  return value;
};

/**
 * Checks whether a value was created by the ordered-object factory.
 *
 * @param {unknown} value - Candidate value.
 * @returns {value is OrderedJsonObject} Whether identity branding proves ordered semantics.
 */
export const isOrderedJsonObject = (value: unknown): value is OrderedJsonObject => {
  return typeof value === 'object' && value !== null && orderedJsonObjects.has(value);
};

/**
 * Checks whether a value is a branded, deliberately unserializable timedelta.
 *
 * @param {unknown} value - Candidate value.
 * @returns {value is GeoJsonTimeDelta} Whether the trusted identity registry contains it.
 */
export const isGeoJsonTimeDelta = (value: unknown): value is GeoJsonTimeDelta => {
  return typeof value === 'object' && value !== null && geoJsonTimeDeltaValues.has(value);
};
