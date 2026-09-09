import type {
  CsvDialectOptions,
  CsvRecordsResult,
  CsvSniffWarningOptions,
  CsvTable,
  PreparedCsvRead,
} from '@csv-types/csv';
import { normalizeCsvInputText } from '@helpers/csv-newlines';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { validateCsvReadDialect } from '@services/parsing/csv-dialect';
import { CsvParseError, PositionedCsvParseError } from '@services/parsing/csv-errors';
import { CsvFieldSizeLimitError, enforceCsvFieldSizeLimit } from '@services/parsing/csv-field-size';
import { parseDefaultRecords } from '@services/parsing/csv-read-default';
import { parseNoDoubleQuoteRecords } from '@services/parsing/csv-read-no-double-quote';
import { parseQuoteNoneRecords } from '@services/parsing/csv-read-quote-none';
import { parseQuoteStringsRecords } from '@services/parsing/csv-read-quote-strings';
import { csvSource } from '@services/parsing/csv-read-state';
import {
  csvSourcePath,
  dropInitialCsvLines,
  resolveDelimiter,
  sniffDelimiter,
} from '@services/parsing/csv-sniff';

/**
 * Parses a complete CSV document into headers, rows, and header provenance.
 *
 * @param {string} text - Source CSV document.
 * @param {CsvDialectOptions} options - Dialect, preparation, and header rules.
 * @returns {CsvTable} Newly allocated table representation.
 * @throws {CsvParseError} When dialect, syntax, or field-size validation fails.
 */
export const parseCsv = (text: string, options: CsvDialectOptions = {}): CsvTable => {
  const { records } = parseCsvRecords(text, options);
  return csvTableFromRecords(records, options);
};

/**
 * Parses records while preserving source-order error precedence.
 *
 * When syntax and field-size checks both fail, the earlier source offset wins.
 *
 * @param {string} text - Source CSV document.
 * @param {CsvDialectOptions} options - Dialect and preparation rules.
 * @param {number} startLine - One-based physical line assigned to prepared source.
 * @param {boolean} sourceStart - Whether a leading BOM marks the beginning of the document.
 * @returns {CsvRecordsResult} Decoded records and next physical line.
 * @throws {CsvParseError} When dialect, syntax, or field-size validation fails.
 */
export const parseCsvRecords = (
  text: string,
  options: CsvDialectOptions = {},
  startLine = 1,
  sourceStart = true,
): CsvRecordsResult => {
  validateCsvReadDialect(options);
  const prepared = prepareCsvRead(text, options);
  let records: string[][] | undefined;
  let parseError: CsvParseError | undefined;
  try {
    records = parseRecordsUnchecked(prepared.source, prepared.options, sourceStart);
  } catch (error) {
    if (!(error instanceof CsvParseError)) throw error;
    parseError = error;
  }

  let fieldSizeError: CsvFieldSizeLimitError | undefined;
  let nextLine = startLine;
  if (prepared.options.maxfieldsize !== undefined) {
    try {
      nextLine = enforceCsvFieldSizeLimit(
        prepared.source,
        {
          ...prepared.options,
          delimiter: prepared.options.delimiter,
        },
        startLine,
      );
    } catch (error) {
      if (error instanceof CsvFieldSizeLimitError) {
        fieldSizeError = error;
      } else {
        throw error;
      }
    }
  }

  if (fieldSizeErrorPrecedesParse(fieldSizeError, parseError)) {
    const completedRecords = records ?? parseError?.records ?? [];
    throw new CsvParseError(
      fieldSizeError.message,
      completedRecords.slice(0, fieldSizeError.completedRecords),
      { cause: fieldSizeError },
    );
  }
  if (parseError) throw parseError;

  return { records: records ?? [], nextLine };
};

const fieldSizeErrorPrecedesParse = (
  fieldSizeError: CsvFieldSizeLimitError | undefined,
  parseError: CsvParseError | undefined,
): fieldSizeError is CsvFieldSizeLimitError => {
  if (fieldSizeError === undefined) return false;
  if (parseError === undefined) return true;
  return (
    parseError instanceof PositionedCsvParseError &&
    fieldSizeError.sourceIndex < parseError.sourceIndex
  );
};

/**
 * Resolve sniffing against the original input, then discard raw physical lines before CSV parsing.
 *
 * @param {string} text - Original CSV source document.
 * @param {CsvDialectOptions} options - Sniffing, skipped-line, and newline rules.
 * @returns {PreparedCsvRead} Normalized source and fully resolved dialect.
 * @throws {Error} When the resolved dialect is invalid.
 */
export const prepareCsvRead = (text: string, options: CsvDialectOptions): PreparedCsvRead => {
  const normalizedText = normalizeCsvInputText(text, options.stdinTextMode);
  const delimiter = resolveDelimiter(options, normalizedText);
  const preparedOptions = {
    ...options,
    delimiter,
    skipLines: 0 as const,
  };
  validateCsvReadDialect(preparedOptions);
  return {
    source: dropInitialCsvLines(normalizedText, options.skipLines ?? 0),
    options: preparedOptions,
  };
};

/**
 * Converts decoded records to a table using configured header semantics.
 *
 * Every record is copied so callers cannot mutate parser-owned arrays.
 *
 * @param {readonly string[][]} records - Decoded records in source order.
 * @param {Pick<CsvDialectOptions, 'noHeaderRow'>} options - Header extraction rule.
 * @returns {CsvTable} Headers, data rows, and default-header provenance.
 */
export const csvTableFromRecords = (
  records: readonly string[][],
  options: Pick<CsvDialectOptions, 'noHeaderRow'> = {},
): CsvTable => {
  if (options.noHeaderRow) {
    const width = records[0]?.length ?? 0;
    return {
      headers: makeDefaultHeaders(width),
      rows: records.map((record) => [...record]),
      defaultHeaders: true,
    };
  }

  const [headers = [], ...rows] = records.map((record) => [...record]);

  return {
    headers,
    rows,
    defaultHeaders: false,
  };
};

/**
 * Reports a warning when delimiter sniffing lacks usable evidence.
 *
 * @param {string} text - Original CSV source document.
 * @param {CsvSniffWarningOptions} options - Sniff limit and skipped-line behavior.
 * @returns {string} Empty text when sniffing succeeds, otherwise warning text.
 */
export const csvSniffWarning = (text: string, options: CsvSniffWarningOptions): string => {
  const sniffLimit = options.snifflimit ?? options.sniffLimit ?? 1024;
  if (sniffLimit === 0) {
    return '';
  }

  if (options.sniffBeforeSkipLines && (options.skipLines ?? 0) > 0 && text.length > 0) {
    return sniffWarning();
  }

  const sniffOptions: CsvSniffWarningOptions = {
    ...options,
    snifflimit: sniffLimit,
    ...(options.sniffBeforeSkipLines ? { skipLines: 0 } : {}),
  };
  if (text.length > 0 && sniffDelimiter(text, sniffOptions) !== undefined) {
    return '';
  }

  return sniffWarning();
};

const sniffWarning = (): string => {
  return `${csvSourcePath}:83: RuntimeWarning: Error sniffing CSV dialect: Could not determine delimiter
  kwargs['dialect'] = csv.Sniffer().sniff(sample)
`;
};

const parseRecordsUnchecked = (
  source: string,
  options: CsvDialectOptions,
  sourceStart: boolean,
): string[][] => {
  const text = sourceStart ? csvSource(source) : source;
  if (options.quoting === 3) {
    return parseQuoteNoneRecords(text, options);
  }
  if (options.quoting === 2 || options.quoting === 4) {
    return parseQuoteStringsRecords(text, options);
  }
  if (options.noDoublequote) {
    return parseNoDoubleQuoteRecords(text, options);
  }

  return parseDefaultRecords(text, options);
};
