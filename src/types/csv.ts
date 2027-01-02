/** CSV parsing and dialect detection options. */
export type CsvDialectOptions = {
  /** Explicit single-character field delimiter. */
  delimiter?: string;
  /** Use a tab delimiter when no explicit delimiter is supplied. */
  tabs?: boolean;
  /** Character used to quote fields. */
  quotechar?: string;
  /** Character used to escape special characters. */
  escapechar?: string;
  /** Numeric quoting mode for CSV output. */
  quoting?: number;
  /** Disable doubled quote characters as the quote escape form. */
  noDoublequote?: boolean;
  /** Ignore whitespace immediately following delimiters. */
  skipInitialSpace?: boolean;
  /** Number of physical input lines ignored before parsing. */
  skipLines?: number;
  /** Treat the first parsed row as data instead of headers. */
  noHeaderRow?: boolean;
  /** Maximum allowed field size in characters. */
  maxfieldsize?: number;
  /** Legacy lowercase delimiter-sniff sample limit. */
  snifflimit?: number;
  /** Delimiter-sniff sample limit. */
  sniffLimit?: number;
  /** Detect the dialect before removing skipped lines. */
  sniffBeforeSkipLines?: boolean;
  /** Apply standard-input newline normalization. */
  stdinTextMode?: boolean;
  /** Reject open quotes, text after a closing quote, and ragged records. */
  strict?: boolean;
};

/** Parsed CSV headers and rows. */
export type CsvTable = {
  /** Resolved header names in column order. */
  headers: string[];
  /** Parsed data rows. */
  rows: string[][];
  /** Whether headers were generated instead of read from input. */
  defaultHeaders?: boolean;
};

/** Options controlling delimiter sniff warnings. */
export type CsvSniffWarningOptions = {
  /** Legacy lowercase delimiter-sniff sample limit. */
  snifflimit?: number;
  /** Delimiter-sniff sample limit. */
  sniffLimit?: number;
  /** Detect the dialect before removing skipped lines. */
  sniffBeforeSkipLines?: boolean;
} & CsvDialectOptions;

/** Parsed records plus next physical input line. */
export type CsvRecordsResult = {
  /** Successfully parsed records, including any header row. */
  records: string[][];
  /** One-based physical line after the last parsed record. */
  nextLine: number;
};

/** Normalized input and resolved read options. */
export type PreparedCsvRead = {
  /** Input text after newline and skipped-line normalization. */
  source: string;
  /** Dialect options with delimiter resolved and skipped lines consumed. */
  options: CsvDialectOptions & {
    /** Resolved single-character delimiter. */
    delimiter: string;
    /** Marker confirming skipped lines were already removed. */
    skipLines: 0;
  };
};

/** CSV serialization options. */
export type CsvWriteOptions = {
  /** Single-character field delimiter. */
  delimiter?: string;
  /** Character used to quote fields. */
  quotechar?: string;
  /** Character used to escape special characters. */
  escapechar?: string;
  /** Text inserted between serialized records. */
  recordDelimiter?: string;
  /** Prefix output with a UTF-8 byte-order mark. */
  addBom?: boolean;
  /** Numeric quoting mode for CSV output. */
  quoting?: number;
  /** Escape quote characters by doubling them. */
  doublequote?: boolean;
  /** Write carriage returns inside cells unchanged instead of as line feeds. */
  keepCarriageReturns?: boolean;
};

/** Marker retaining an exact numeric spelling during serialization. */
export type CsvRawNumber = {
  /** Exact source spelling emitted without numeric coercion. */
  __csvRawNumber: string;
};

/** Options for reading CSV text into rows. */
export type CsvReaderOptions = {
  /** Include the resolved header row in returned rows. */
  readonly header?: boolean;
  /** Prefix rows with physical input line numbers. */
  readonly lineNumbers?: boolean;
} & CsvDialectOptions;

/** Options for writing row arrays as CSV. */
export type CsvWriterOptions = {
  /** Treat each row's first value as metadata instead of CSV data. */
  readonly lineNumbers?: boolean;
} & CsvWriteOptions;

/** Options for reading CSV rows as dictionaries. */
export type CsvDictReaderOptions = {
  /** Explicit dictionary keys; otherwise keys come from the first row. */
  readonly fieldNames?: readonly string[];
  /** Key used for surplus fields; use null to discard them. */
  readonly restKey?: string | symbol | null;
  /** Value used for missing fields. Defaults to null. */
  readonly restValue?: string | null;
} & CsvDialectOptions;

/** Dictionary row returned by CsvDictReader. */
export type CsvDictionaryRow = Record<string, string | string[] | null> & {
  /** Symbol-keyed storage used for fields beyond the declared headers. */
  [key: symbol]: string[] | undefined;
};

/** Options for writing dictionaries as CSV rows. */
export type CsvDictWriterOptions = {
  /** Whether unknown dictionary keys raise or are ignored. */
  readonly extrasAction?: 'raise' | 'ignore';
  /** Treat line-number metadata as non-CSV data. */
  readonly lineNumbers?: boolean;
  /** Value serialized for missing dictionary keys. */
  readonly restValue?: unknown;
} & CsvWriteOptions;

/** Parsed CSV record with its physical source line. */
export type CsvStreamRecord = {
  /** Parsed field values. */
  record: string[];
  /** One-based physical source line. */
  line: number;
};
