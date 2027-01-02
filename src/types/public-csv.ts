/** One immutable CSV row. */
export type CsvRow = readonly string[];

/** One object-shaped CSV record. */
export type CsvObject = Record<string, string | null>;

/** Value produced by `cast: true`. */
export type CsvScalar = string | number | boolean | null;

/** Position of a cell passed to a cast function. */
export type CsvCellContext = {
  /** Property name that receives the value. */
  readonly header: string;
  /** Zero-based column position in the input. */
  readonly column: number;
  /** Zero-based position of the object in the result. */
  readonly row: number;
};

/** Converts one cell to a typed value. */
export type CsvCast<T> = (value: string, context: CsvCellContext) => T;

/** Chunks accepted by the streaming parsers. */
export type CsvChunks = AsyncIterable<Uint8Array | string> | Iterable<Uint8Array | string>;

/** Human-readable CSV quoting modes. */
export type CsvQuoteMode = 'minimal' | 'all' | 'non-numeric' | 'none' | 'strings' | 'not-null';

/** TypeScript-native CSV parsing options. */
export type CsvParseOptions = {
  /** One-character delimiter, or `auto` to detect comma, tab, semicolon, or pipe. */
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
  /** Remove whitespace around every cell, including header names. */
  readonly trim?: boolean;
  /** Leave out records whose cells are all empty. */
  readonly skipEmptyRows?: boolean;
  /** Reject open quotes, text after a closing quote, and records of a different width. */
  readonly strict?: boolean;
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
  /** Put an apostrophe before text that a spreadsheet would run as a formula. */
  readonly escapeFormulas?: boolean;
};

/** Options for parsing header-first CSV into objects. */
export type CsvObjectParseOptions = CsvParseOptions & {
  /** Whether the first input row contains property names. */
  readonly header?: boolean;
  /** Explicit property names; otherwise the first row supplies them. */
  readonly headers?: readonly string[];
  /** Change a name from the first row; return null to leave the column out. */
  readonly mapHeader?: (name: string, column: number) => string | null;
  /** Handling of repeated names: `last` (default) keeps the last value, `rename` gives `name_2`. */
  readonly duplicateHeaders?: 'rename' | 'error' | 'last';
  /** Handling for row cells beyond known headers. */
  readonly extraColumns?: 'error' | 'ignore';
  /** Value assigned to missing cells. */
  readonly missingValue?: string | null;
  /** Keep every cell as text. */
  readonly cast?: false;
};

/** Options for parsing CSV into objects with typed values. */
export type CsvCastOptions<T = CsvScalar> = Omit<CsvObjectParseOptions, 'cast' | 'missingValue'> & {
  /** `true` converts booleans, numbers, and empty cells; a function converts each cell itself. */
  readonly cast: boolean | CsvCast<T>;
  /** Value assigned to missing cells. */
  readonly missingValue?: NoInfer<T> | null;
};

/** Options for serializing objects as header-first CSV. */
export type CsvObjectStringifyOptions = CsvStringifyOptions & {
  /** Whether to emit the property-name row. */
  readonly header?: boolean;
  /** Explicit output property order; otherwise first-seen key order is used. */
  readonly headers?: readonly string[];
};
