/** Parsed command arguments with positional values. */
export type PositionalArgs = {
  /** Positional values collected by the argument parser. */
  _: Array<string | number>;
};

/** Early command action handled without normal command execution. */
export type ArgparseSpecialAction = 'help' | 'version';

/** Shared legacy command-line CSV options. */
export type CommonOptions = {
  /** Input delimiter. */
  delimiter?: string;
  /** Whether input is tab-delimited. */
  tabs?: boolean;
  /** Input quote character. */
  quotechar?: string;
  /** Numeric legacy quoting mode. */
  quoting?: number;
  /** Whether doubled quotes are disabled. */
  noDoublequote?: boolean;
  /** Input escape character. */
  escapechar?: string;
  /** Maximum input field length. */
  maxfieldsize?: number;
  /** Input text encoding. */
  encoding?: string;
  /** Value parsing locale. */
  locale?: string;
  /** Whether input omits a header row. */
  noHeaderRow?: boolean;
  /** Number of initial physical lines to skip. */
  skipLines?: number;
  /** Whether verbose command errors are enabled. */
  verbose?: boolean;
  /** Whether line numbers are emitted. */
  linenumbers?: boolean;
  /** Whether output starts with a UTF-8 BOM. */
  addBom?: boolean;
  /** Whether column indexes are zero-based. */
  zero?: boolean;
  /** Whether spaces after delimiters are skipped. */
  skipInitialSpace?: boolean;
  /** Legacy spelling of the initial-space option. */
  skipinitialspace?: boolean;
  /** Whether blank values are retained. */
  blanks?: boolean;
  /** Strings interpreted as null. */
  nullValue?: string[];
  /** Date parsing format. */
  dateFormat?: string;
  /** Date-time parsing format. */
  datetimeFormat?: string;
  /** Whether leading-zero numbers remain strings. */
  noLeadingZeroes?: boolean;
  /** Legacy spelling of the delimiter sniff limit. */
  snifflimit?: number;
  /** Delimiter sniff limit. */
  sniffLimit?: number;
  /** Whether delimiter sniffing runs before line skipping. */
  sniffBeforeSkipLines?: boolean;
  /** Whether standard input is decoded as text before parsing. */
  stdinTextMode?: boolean;
};
