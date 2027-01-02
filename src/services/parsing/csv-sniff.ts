import type { CsvDialectOptions } from '@csv-types/csv';
import { normalizeCsvInputText } from '@helpers/csv-newlines';

/**
 * Selects the effective delimiter from tab, explicit, sniffed, and default values.
 *
 * @param {CsvDialectOptions} options - Dialect selection and sniffing settings.
 * @param {string} text - Optional source sample used for delimiter detection.
 * @returns {string} Effective one-character delimiter.
 */
export const resolveDelimiter = (options: CsvDialectOptions, text?: string): string => {
  if (options.tabs) {
    return '\t';
  }

  if (options.delimiter) {
    return options.delimiter;
  }

  return (text === undefined ? undefined : sniffDelimiter(text, options)) ?? ',';
};

/**
 * Detects a delimiter whose unquoted count is consistent across logical records.
 *
 * @param {string} text - Source text from which to take a bounded sample.
 * @param {CsvDialectOptions} options - Sniff limit, quoting, and skipped-line rules.
 * @returns {string | undefined} Best supported delimiter, or undefined without evidence.
 */
export const sniffDelimiter = (text: string, options: CsvDialectOptions): string | undefined => {
  const lines = sniffedRecords(text, options);
  if (lines.length === 0) {
    return undefined;
  }

  let best: { delimiter: string; score: number } | undefined;
  for (const delimiter of [',', '\t', ';', '|']) {
    const counts = lines.map((line) =>
      countDelimiterOutsideQuotes(line, delimiter, options.quotechar ?? '"'),
    );
    if (!counts.every((count) => count > 0 && count === counts[0])) {
      continue;
    }
    const score = Math.max(...counts) * lines.length;
    if (!best || score > best.score) {
      best = { delimiter, score };
    }
  }

  return best?.delimiter;
};

/**
 * Reports whether the header uses some other delimiter although detection fell back to a comma.
 *
 * @param {string} text - Source text from which to take a bounded sample.
 * @param {CsvDialectOptions} options - Explicit delimiter, sniff limit, and quoting rules.
 * @returns {boolean} Whether the caller should name the delimiter.
 */
export const hasAmbiguousDelimiter = (text: string, options: CsvDialectOptions): boolean => {
  if (options.tabs || options.delimiter || sniffDelimiter(text, options) !== undefined) {
    return false;
  }
  const header = sniffedRecords(text, options).at(0) ?? '';
  const quotechar = options.quotechar ?? '"';
  return (
    countDelimiterOutsideQuotes(header, ',', quotechar) === 0 &&
    ['\t', ';', '|'].some(
      (delimiter) => countDelimiterOutsideQuotes(header, delimiter, quotechar) > 0,
    )
  );
};

const sniffedRecords = (text: string, options: CsvDialectOptions): string[] => {
  const sniffLimit = options.snifflimit ?? options.sniffLimit;
  if (sniffLimit === undefined || sniffLimit === 0) {
    return [];
  }

  const source = csvSniffSource(text, options);
  const sample = sniffLimit === -1 ? source : source.slice(0, sniffLimit);
  const { records, unfinished } = logicalCsvRecords(sample, options.quotechar ?? '"');
  const complete = records.filter((line) => line.length > 0);
  // Without one complete record, the start of a long header is still good evidence.
  const addUnfinished = sample.length === source.length || complete.length === 0;
  return addUnfinished && unfinished.length > 0 ? [...complete, unfinished] : complete;
};

/**
 * Reports whether a stream prefix contains the full sniff sample plus lookahead.
 *
 * @param {string} text - Buffered stream prefix.
 * @param {CsvDialectOptions} options - Sniff limit and source-normalization rules.
 * @returns {boolean} Whether delimiter detection can complete without more input.
 */
export const csvSniffSampleReady = (text: string, options: CsvDialectOptions): boolean => {
  const sniffLimit = options.snifflimit ?? options.sniffLimit;
  return (
    sniffLimit !== undefined && sniffLimit > 0 && csvSniffSource(text, options).length > sniffLimit
  );
};

const csvSniffSource = (text: string, options: CsvDialectOptions): string => {
  const normalizedText = normalizeCsvInputText(text, options.stdinTextMode);
  return options.sniffBeforeSkipLines
    ? normalizedText
    : dropInitialCsvLines(normalizedText, options.skipLines ?? 0);
};

const logicalCsvRecords = (
  sample: string,
  quotechar: string,
): { records: string[]; unfinished: string } => {
  const records: string[] = [];
  let record = '';
  let inQuotes = false;

  for (let index = 0; index < sample.length; index += 1) {
    const character = sample.charAt(index);
    if (quotechar && sample.startsWith(quotechar, index)) {
      const nextIndex = index + quotechar.length;
      if (inQuotes && sample.startsWith(quotechar, nextIndex)) {
        record += `${quotechar}${quotechar}`;
        index = nextIndex + quotechar.length - 1;
        continue;
      }
      inQuotes = !inQuotes;
      record += quotechar;
      index = nextIndex - 1;
      continue;
    }
    if (!inQuotes && (character === '\n' || character === '\r')) {
      records.push(record);
      record = '';
      if (character === '\r' && sample[index + 1] === '\n') {
        index += 1;
      }
      continue;
    }
    record += character;
  }

  return { records, unfinished: record };
};

/**
 * Removes a fixed number of physical lines while recognizing CRLF as one break.
 *
 * @param {string} text - Source text to trim.
 * @param {number} count - Number of leading physical lines to discard.
 * @returns {string} Remaining source text, or empty text when all lines are skipped.
 */
export const dropInitialCsvLines = (text: string, count: number): string => {
  if (count <= 0) {
    return text;
  }

  let skipped = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text.charAt(index);
    if (character !== '\n' && character !== '\r') {
      continue;
    }
    if (character === '\r' && text[index + 1] === '\n') {
      index += 1;
    }
    skipped += 1;
    if (skipped === count) {
      return text.slice(index + 1);
    }
  }

  return '';
};

const countDelimiterOutsideQuotes = (
  line: string,
  delimiter: string,
  quotechar: string,
): number => {
  let count = 0;
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    if (quotechar && line.startsWith(quotechar, index)) {
      const nextIndex = index + quotechar.length;
      if (inQuotes && line.startsWith(quotechar, nextIndex)) {
        index = nextIndex + quotechar.length - 1;
      } else {
        inQuotes = !inQuotes;
        index = nextIndex - 1;
      }
      continue;
    }
    if (!inQuotes && line.startsWith(delimiter, index)) {
      count += 1;
      index += delimiter.length - 1;
    }
  }
  return count;
};
