import { stringify } from 'csv-stringify/sync';

import type { CsvRawNumber, CsvWriteOptions } from '@csv-types/csv';
import { validateWriteDialect } from '@services/parsing/csv-dialect';
import { CsvWriteError } from '@services/parsing/csv-errors';

/**
 * Marks already-normalized numeric text for non-numeric CSV quoting decisions.
 *
 * @param {string} value - Exact numeric spelling to preserve.
 * @returns {CsvRawNumber} Opaque writer value carrying the original spelling.
 */
export const rawCsvNumber = (value: string): CsvRawNumber => {
  return { __csvRawNumber: value };
};

const isCsvRawNumber = (value: unknown): value is CsvRawNumber => {
  return typeof value === 'object' && value !== null && '__csvRawNumber' in value;
};

/**
 * Serializes rows without mutation using Python-compatible CSV dialect and quoting rules.
 * Partial failures throw {@link CsvWriteError} with recoverable output.
 *
 * @param {readonly (readonly unknown[])[]} rows - Rows and scalar values to serialize.
 * @param {CsvWriteOptions} options - Dialect, quoting, newline, and BOM settings.
 * @returns {string} Complete CSV document, including configured record delimiters.
 * @throws {CsvWriteError} When a field cannot be represented by the dialect.
 */
export const stringifyCsv = (
  rows: readonly (readonly unknown[])[],
  options: CsvWriteOptions = {},
): string => {
  validateWriteDialect(options);
  const mutableRows = rows.map((row) => row.map(normalizeCsvWriterValue));
  const quotechar = options.quotechar ?? '"';
  const escapechar = options.escapechar ?? '"';

  if (usesCustomCsvWriter(options)) {
    const bom = options.addBom ? '\uFEFF' : '';
    try {
      return `${bom}${stringifyCsvCustom(mutableRows, {
        delimiter: options.delimiter ?? ',',
        quotechar,
        escapechar: options.escapechar,
        recordDelimiter: options.recordDelimiter ?? '\n',
        quoting: options.quoting,
        doublequote: options.doublequote,
      })}`;
    } catch (error) {
      if (error instanceof CsvWriteError) {
        throw new CsvWriteError(error.message, `${bom}${error.output}`, { cause: error });
      }
      throw error;
    }
  }

  const output = stringify(mutableRows, {
    delimiter: options.delimiter ?? ',',
    quote: quotechar,
    escape: escapechar,
    record_delimiter: options.recordDelimiter ?? '\n',
    quoted: options.quoting === 1,
    quoted_empty: options.quoting === 1,
    quoted_string: options.quoting === 2,
  });

  return `${options.addBom ? '\uFEFF' : ''}${output}`;
};

const usesCustomCsvWriter = (options: CsvWriteOptions): boolean => {
  if ((options.quoting ?? 0) === 0) return true;
  if ([2, 3, 4, 5].includes(options.quoting ?? -1)) return true;
  return options.doublequote === false || options.escapechar !== undefined;
};

/**
 * Normalizes carriage returns in string values to writer-compatible newlines.
 *
 * Non-string values pass through unchanged for later coercion and quoting.
 *
 * @param {unknown} value - Candidate writer value.
 * @returns {unknown} Normalized string or the original non-string value.
 */
export const normalizeCsvWriterValue = (value: unknown): unknown => {
  return typeof value === 'string' ? value.replaceAll('\r', '\n') : value;
};

const stringifyCsvCustom = (
  rows: readonly unknown[][],
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'escapechar' | 'quoting' | 'doublequote'>,
): string => {
  let output = '';
  for (const row of rows) {
    let line: string;
    try {
      line = row
        .map((value) => stringifyCustomField(value, options, row.length))
        .join(options.delimiter);
    } catch (error) {
      if (error instanceof Error) {
        throw new CsvWriteError(error.message, output, { cause: error });
      }
      throw error;
    }
    output += `${line}${options.recordDelimiter}`;
  }
  return output;
};

const stringifyCustomField = (
  value: unknown,
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'escapechar' | 'quoting' | 'doublequote'>,
  rowLength: number,
): string => {
  const text = csvWriterText(value);

  if (options.quoting === 3) {
    return escapeSpecials(text, options, 'quote-none');
  }

  const mode = options.doublequote === false ? 'no-doublequote' : 'doublequote';
  const escaped = escapeSpecials(text, options, mode);
  const mustQuote = shouldQuoteCustomField(value, text, rowLength, options);

  if (!mustQuote) {
    return escaped;
  }

  return `${options.quotechar}${escaped}${options.quotechar}`;
};

const csvWriterText = (value: unknown): string => {
  if (isCsvRawNumber(value)) return value.__csvRawNumber;
  if (value === null || value === undefined) return '';
  // CSV writer intentionally applies JavaScript's normal scalar/object coercion.
  // eslint-disable-next-line @typescript-eslint/no-base-to-string
  return String(value);
};

const shouldQuoteCustomField = (
  value: unknown,
  text: string,
  rowLength: number,
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'quoting' | 'doublequote'>,
): boolean => {
  if (shouldQuoteByMode(value, text, rowLength, options.quoting)) return true;
  return shouldQuoteByContent(text, options);
};

const shouldQuoteByMode = (
  value: unknown,
  text: string,
  rowLength: number,
  quoting: number | undefined,
): boolean => {
  if (quoting === 1) return true;
  if (quoting === 2 && !isQuoteNonnumericNumber(value)) return true;
  if (quoting === 4 && typeof value === 'string') return true;
  if (quoting === 5 && value !== null && value !== undefined) return true;
  return (quoting ?? 0) === 0 && rowLength === 1 && text === '';
};

const shouldQuoteByContent = (
  text: string,
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'doublequote'>,
): boolean => {
  if (text.includes(options.delimiter)) return true;
  if (options.doublequote !== false && text.includes(options.quotechar)) return true;
  if (text.includes('\n') || text.includes('\r')) return true;
  return includesRecordDelimiterCharacter(text, options.recordDelimiter);
};

const isQuoteNonnumericNumber = (value: unknown): boolean => {
  return isCsvRawNumber(value) || (typeof value === 'number' && Number.isFinite(value));
};

const escapeSpecials = (
  value: string,
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'escapechar'>,
  mode: 'doublequote' | 'no-doublequote' | 'quote-none',
): string => {
  const escapechar = options.escapechar;
  let output = '';
  for (const character of value) {
    if (!escapechar && shouldEscapeWithEscapechar(character, options, mode)) {
      throw new Error('Error: need to escape, but no escapechar set');
    }

    if (mode === 'doublequote' && character === options.quotechar) {
      output += `${options.quotechar}${options.quotechar}`;
      continue;
    }

    if (escapechar && shouldEscapeWithEscapechar(character, options, mode)) {
      output += escapechar;
    }
    output += character;
  }

  return output;
};

const shouldEscapeWithEscapechar = (
  character: string,
  options: Required<Pick<CsvWriteOptions, 'delimiter' | 'quotechar' | 'recordDelimiter'>> &
    Pick<CsvWriteOptions, 'escapechar'>,
  mode: 'doublequote' | 'no-doublequote' | 'quote-none',
): boolean => {
  if (character === options.escapechar) {
    return true;
  }

  if (mode === 'no-doublequote') {
    return character === options.quotechar;
  }

  if (mode === 'quote-none') {
    return (
      character === options.quotechar ||
      character === options.delimiter ||
      character === '\n' ||
      character === '\r' ||
      options.recordDelimiter.includes(character)
    );
  }

  return false;
};

const includesRecordDelimiterCharacter = (value: string, recordDelimiter: string): boolean => {
  for (const character of recordDelimiter) {
    if (value.includes(character)) {
      return true;
    }
  }
  return false;
};
