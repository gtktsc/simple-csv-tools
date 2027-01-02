/** Input formats inferred from common filenames. */
export type GuessableInputFormat = 'csv' | 'dbf' | 'fixed' | 'json' | 'ods' | 'xls' | 'xlsx';

/** One field in a fixed-width input schema. */
export type FixedWidthField = {
  /** Output column name. */
  readonly name: string;
  /** Zero-based character offset where the field begins. */
  readonly start: number;
  /** Number of characters assigned to the field. */
  readonly length: number;
};

/** Shared fixed-width parsing options. */
export type FixedWidthOptions = {
  /** Input lines ignored before parsing records. */
  readonly skipLines?: number;
  /** Character encoding used for byte input. */
  readonly encoding?: string;
};

/** Async fixed-width parsing options. */
export type FixedWidthAsyncOptions = {
  /** Remove null characters from decoded input chunks. */
  readonly stripNullCharacters?: boolean;
} & FixedWidthOptions;

/** Complete text, text lines, or encoded byte chunks. Iterable modes cannot be mixed. */
export type FixedWidthInput = string | Iterable<string> | Iterable<Uint8Array>;

/** Fixed-width to CSV conversion options. */
export type FixedToCsvOptions = {
  /** Optional sink receiving serialized CSV chunks. */
  readonly write?: (chunk: string) => void;
} & FixedWidthOptions;

/** Scalar value supported in a GeoJSON-derived CSV row. */
export type GeoJsonCsvCell = string | number | boolean;

/** CSV row derived from one GeoJSON feature. */
export type GeoJsonCsvRow = GeoJsonCsvCell[];

/** GeoJSON geometry accepted by conversion helpers. */
export type GeoJsonGeometry = {
  /** GeoJSON geometry type name. */
  readonly type?: string;
  /** Geometry coordinate tree. */
  readonly coordinates?: readonly unknown[];
  /** Additional geometry members preserved during conversion. */
  readonly [key: string]: unknown;
};

/** GeoJSON feature accepted by conversion helpers. */
export type GeoJsonFeature = {
  /** GeoJSON object type, normally `Feature`. */
  readonly type?: string;
  /** Optional stable feature identifier. */
  readonly id?: string | number;
  /** Attribute values converted into CSV columns. */
  readonly properties?: Readonly<Record<string, unknown>> | null;
  /** Optional feature geometry. */
  readonly geometry?: GeoJsonGeometry | null;
};

/** GeoJSON feature collection accepted by conversion helpers. */
export type GeoJsonFeatureCollection = {
  /** Required GeoJSON collection discriminator. */
  readonly type: 'FeatureCollection';
  /** Ordered features converted into CSV rows. */
  readonly features: readonly GeoJsonFeature[];
};
