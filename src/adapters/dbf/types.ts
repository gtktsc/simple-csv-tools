/** Decoded DBF content with records aligned to field names. */
export type DbfTable = {
  /** Field names in physical descriptor order. */
  headers: string[];
  /** Active records decoded to CSV-compatible text. */
  rows: string[][];
};

/** Parsed DBF field descriptor needed to decode record bytes. */
export type DbfField = {
  /** Field name decoded from the descriptor encoding. */
  name: string;
  /** Single-character dBASE or Visual FoxPro field code. */
  type: string;
  /** Fixed record width in bytes. */
  length: number;
  /** Declared digits after the decimal point. */
  decimals: number;
};

/** Raw memo payload plus the storage mode that controls text decoding. */
export type DbfMemoValue = {
  /** Memo bytes without container headers or terminators. */
  data: Buffer;
  /** Whether bytes must be exposed literally instead of decoded as text. */
  binary: boolean;
};

/** Reads one memo block by its one-based DBF memo index. */
export type DbfMemoReader = (index: number) => DbfMemoValue | undefined;

/** Converts a record's memo reference into CSV-compatible field text. */
export type DbfMemoResolver = (raw: Buffer, field: DbfField) => string;
