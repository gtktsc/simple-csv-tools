import type { CommonOptions, PositionalArgs } from '@csv-types/cli';
import type { JsonScalar, TypedColumnType } from '@csv-types/inference';

/** Parsed arguments for the CSV-to-JSON command. */
export type CsvjsonArgs = {
  /** Pretty-print indentation width. */
  indent?: number;
  /** Column used as object keys. */
  key?: string;
  /** Whether JSON objects stream one per line. */
  stream?: boolean;
  /** Latitude selector. */
  lat?: string;
  /** Longitude selector. */
  lon?: string;
  /** GeoJSON geometry type selector. */
  type?: string;
  /** GeoJSON geometry selector. */
  geometry?: string;
  /** GeoJSON coordinate reference system. */
  crs?: string;
  /** Whether GeoJSON bounding boxes are included. */
  bbox?: boolean;
  /** Whether GeoJSON bounding boxes are omitted. */
  noBbox?: boolean;
  /** Legacy delimiter sniff limit. */
  snifflimit?: number;
  /** Whether scalar type inference is disabled. */
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

/** Inferred CSV-to-JSON column type. */
export type ColumnType = TypedColumnType;

/** JSON-compatible value with exact-token wrappers. */
export type CsvjsonValue = JsonScalar | RawJson;

/** CSV row represented as a JSON object. */
export type JsonObject = Record<string, CsvjsonValue>;

/** Exact JSON token retained through serialization. */
export type RawJson = {
  /** Exact serialized JSON token. */
  __simpleCsvToolsRawJson: string;
  /** Stable object-key representation. */
  keyString: string;
};

/** Timedelta value retained for GeoJSON serialization. */
export type GeoJsonTimeDelta = {
  /** Exact timedelta text. */
  __simpleCsvToolsGeoJsonTimeDelta: string;
};

/** Object retaining original property insertion order. */
export type OrderedJsonObject = {
  /** Ordered property entries. */
  __simpleCsvToolsOrderedObject: Array<[string, unknown]>;
};

/** Parsed GeoJSON coordinate and its serialization token. */
export type GeoCoordinate = {
  /** Numeric coordinate used for bounds. */
  value: number;
  /** Original JSON representation. */
  json: unknown;
};
