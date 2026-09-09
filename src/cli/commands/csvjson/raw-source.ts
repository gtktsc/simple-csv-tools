import { CsvError } from 'csv-parse/sync';

import type { CsvDialectOptions } from '@services/parsing/csv';
import { isCsvLineBreak } from '@services/parsing/csv-read-state';

type RawCsvSource = {
  source: string;
  records: string[];
  removedLines: number;
};

type RawCsvScanState = {
  source: string;
  delimiter: string;
  quote: string;
  escape: string;
  recordDelimiter?: string;
  inQuotes: boolean;
  fieldHasValue: boolean;
};

/**
 * Removes legacy raw-reader initial whitespace while retaining original record text.
 *
 * csv-parse 7 trims additional Unicode characters. Keep the prior five ASCII
 * whitespace characters, with CSV syntax taking precedence over trimming.
 *
 * @param {string} source - Prepared CSV text without its initial BOM.
 * @param {CsvDialectOptions} options - Resolved delimiter, quote, and escape rules.
 * @returns {RawCsvSource} Trimmed input, original logical records, and removed line breaks.
 */
export const prepareRawCsvInitialSpace = (
  source: string,
  options: CsvDialectOptions,
): RawCsvSource => {
  const state = rawCsvScanState(source, options);
  const parts: string[] = [];
  const records: string[] = [];
  let copiedThrough = 0;
  let recordStart = 0;
  let removedLines = 0;

  for (let index = 0; index < source.length; index += 1) {
    const quotedEnd = skipRawCsvEscape(state, index) ?? skipRawCsvQuote(state, index);
    if (quotedEnd !== undefined) {
      index = quotedEnd;
      continue;
    }
    if (state.inQuotes) {
      state.fieldHasValue = true;
      continue;
    }

    discoverRawRecordDelimiter(state, index);
    if (state.recordDelimiter && source.startsWith(state.recordDelimiter, index)) {
      index += state.recordDelimiter.length - 1;
      records.push(source.slice(recordStart, index + 1));
      recordStart = index + 1;
      state.fieldHasValue = false;
      continue;
    }
    if (source.startsWith(state.delimiter, index)) {
      index += state.delimiter.length - 1;
      state.fieldHasValue = false;
      continue;
    }
    const character = source[index];
    if (!state.fieldHasValue && /[ \t\f\r\n]/.test(character)) {
      if (index > copiedThrough) parts.push(source.slice(copiedThrough, index));
      copiedThrough = index + 1;
      if (isCsvLineBreak(character)) removedLines += 1;
      continue;
    }
    state.fieldHasValue = true;
  }

  if (recordStart < source.length) records.push(source.slice(recordStart));
  parts.push(source.slice(copiedThrough));
  return { source: parts.join(''), records, removedLines };
};

const rawCsvScanState = (source: string, options: CsvDialectOptions): RawCsvScanState => ({
  source,
  delimiter: options.delimiter ?? ',',
  quote: options.quotechar ?? '"',
  escape: options.escapechar ?? options.quotechar ?? '"',
  inQuotes: false,
  fieldHasValue: false,
});

const skipRawCsvEscape = (state: RawCsvScanState, index: number): number | undefined => {
  const { source, escape, quote } = state;
  if (!state.inQuotes || !source.startsWith(escape, index)) return undefined;
  const escapedIndex = index + escape.length;
  if (escapedIndex >= source.length) return undefined;
  if (escape === quote && !source.startsWith(quote, escapedIndex)) return undefined;
  state.fieldHasValue = true;
  return escapedIndex + (source.startsWith(quote, escapedIndex) ? quote.length - 1 : 0);
};

const skipRawCsvQuote = (state: RawCsvScanState, index: number): number | undefined => {
  const { source, delimiter, quote } = state;
  if (!source.startsWith(quote, index)) return undefined;
  if (!state.inQuotes) {
    if (state.fieldHasValue) return undefined;
    state.inQuotes = true;
    return index + quote.length - 1;
  }
  state.inQuotes = false;
  const nextIndex = index + quote.length;
  discoverRawRecordDelimiter(state, nextIndex);
  if (
    nextIndex < source.length &&
    !source.startsWith(delimiter, nextIndex) &&
    !(state.recordDelimiter && source.startsWith(state.recordDelimiter, nextIndex))
  ) {
    state.fieldHasValue = true;
  }
  return nextIndex - 1;
};

const discoverRawRecordDelimiter = (state: RawCsvScanState, index: number): void => {
  const character = state.source[index];
  if (state.recordDelimiter !== undefined || !isCsvLineBreak(character)) return;
  state.recordDelimiter = state.source.startsWith('\r\n', index) ? '\r\n' : character;
};

/**
 * Restores source line numbers for an EOF quoting failure after initial trimming.
 *
 * @param {unknown} error - Original parser failure with its structured context.
 * @param {number} removedLines - Physical line breaks omitted from parser input.
 * @returns {void} Updates the original error's line context and corresponding message.
 */
export const restoreRawCsvErrorLines = (error: unknown, removedLines: number): void => {
  if (!(error instanceof CsvError) || error.code !== 'CSV_QUOTE_NOT_CLOSED') return;
  if (typeof error.lines !== 'number' || removedLines === 0) return;
  error.lines += removedLines;
  error.message = `Quote Not Closed: the parsing is finished with an opening quote at line ${error.lines}`;
};
