/** One immutable CSV row. */
export type CsvRow = readonly string[];

/** One object-shaped CSV record. */
export type CsvObject = Record<string, string | null>;

/** Human-readable CSV quoting modes. */
export type CsvQuoteMode = 'minimal' | 'all' | 'non-numeric' | 'none' | 'strings' | 'not-null';

/** TypeScript-native CSV parsing options. */
export type CsvParseOptions = {
  /** Explicit one-character delimiter. */
  readonly delimiter?: string;
  /** One-character quote marker. */
  readonly quote?: string;
  /** One-character escape marker. */
  readonly escape?: string;
  /** Quoting interpretation. */
  readonly quoteMode?: CsvQuoteMode;
  /** Whether doubled quote characters escape a quote. */
  readonly doubleQuote?: boolean;
  /** Ignore whitespace immediately following delimiters. */
  readonly skipInitialSpace?: boolean;
  /** Number of physical input lines skipped before parsing. */
  readonly skipLines?: number;
  /** Delimiter detection sample size; `-1` reads the complete input. */
  readonly sniffLimit?: number;
  /** Detect the delimiter before skipped lines are removed. */
  readonly sniffBeforeSkipLines?: boolean;
  /** Maximum decoded field size. */
  readonly maxFieldSize?: number;
  /** Normalize CRLF and CR input into LF before parsing. */
  readonly normalizeLineEndings?: boolean;
};

/** TypeScript-native CSV serialization options. */
export type CsvStringifyOptions = {
  /** Explicit one-character delimiter. */
  readonly delimiter?: string;
  /** One-character quote marker. */
  readonly quote?: string;
  /** One-character escape marker. */
  readonly escape?: string;
  /** Quoting behavior. */
  readonly quoteMode?: CsvQuoteMode;
  /** Whether doubled quote characters escape a quote. */
  readonly doubleQuote?: boolean;
  /** Text emitted between records. */
  readonly recordDelimiter?: string;
  /** Prefix output with a UTF-8 byte-order mark. */
  readonly addBom?: boolean;
};

/** Options for parsing header-first CSV into objects. */
export type CsvObjectParseOptions = CsvParseOptions & {
  /** Whether the first input row contains property names. */
  readonly header?: boolean;
  /** Explicit property names; otherwise the first row supplies them. */
  readonly headers?: readonly string[];
  /** Handling for row cells beyond known headers. */
  readonly extraColumns?: 'error' | 'ignore';
  /** Value assigned to missing cells. */
  readonly missingValue?: string | null;
};

/** Options for serializing objects as header-first CSV. */
export type CsvObjectStringifyOptions = CsvStringifyOptions & {
  /** Whether to emit the property-name row. */
  readonly header?: boolean;
  /** Explicit output property order; otherwise first-seen key order is used. */
  readonly headers?: readonly string[];
};
