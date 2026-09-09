/** Internal controls for resolving one column identifier. */
export type ColumnIdentifierOptions = {
  /** Interpret numeric column positions from zero instead of one. */
  zero?: boolean;
  /** Offset applied to resolved numeric positions. */
  columnOffset?: number;
  /** Skip identifiers that do not resolve to known columns. */
  ignoreUnknown?: boolean;
  /** Resolve the complement of the requested columns. */
  excluded?: boolean;
  /** Treat generated default headers as numeric positions. */
  defaultHeaders?: boolean;
  /** Allow tuple-style column-name syntax. */
  tupleColumnNames?: boolean;
};

/** Public options for resolving a list of column identifiers. */
export type ParseColumnIdentifierOptions = {
  /** Offset applied to resolved numeric positions. */
  readonly columnOffset?: number;
  /** Additional identifiers removed from the resolved selection. */
  readonly excludedColumns?: string;
};
