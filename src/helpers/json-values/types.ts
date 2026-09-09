/** Collision-free string tokens used to represent JSON constants during native parsing. */
export type JsonMarkers = {
  /** Token substituted for positive infinity. */
  infinity: string;
  /** Token substituted for not-a-number. */
  nan: string;
  /** Token substituted for negative infinity. */
  negativeInfinity: string;
};

/** Valid JSON source plus enough metadata to reconstruct original errors and constants. */
export type TransformedJson = {
  /** Tokens unique to original source strings. */
  markers: JsonMarkers;
  /** Original source offset for each transformed character. */
  originalPositions: number[];
  /** Native-parseable JSON source. */
  source: string;
};

/** Numeric value retaining exact source spelling alongside its JavaScript approximation. */
export type JsonNumber = {
  /** Original JSON numeric token. */
  __jsonNumber: string;
  /** JavaScript number used by compatible consumers. */
  value: number;
};

/** Controls lossless number and object-order behavior during JSON parsing. */
export type JsonParseOptions = {
  /** Wrap numbers with their exact source token. */
  preserveNumberText?: boolean;
  /** Represent objects as insertion-ordered maps. */
  preserveObjectOrder?: boolean;
};

/** Keyed JSON container supported by shared traversal helpers. */
export type JsonObject = Record<string, unknown> | Map<string, unknown>;
