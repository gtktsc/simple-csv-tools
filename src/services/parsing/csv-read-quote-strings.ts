import type { CsvDialectOptions } from '@csv-types/csv';
import { stringRepr } from '@helpers/value-repr';
import { formatNumericFloat, parseNumericFloat } from '@services/inference/number-format';
import { PositionedCsvParseError } from '@services/parsing/csv-errors';
import {
  embeddedCsvLineBreak,
  escapedCsvCharacterAt,
  hasPendingCsvRecord,
  isBareTextCarriageReturn,
  isCarriageReturnLineFeed,
  isCsvLineBreak,
  isEmptyPendingRecord,
  shouldOpenCsvQuote,
  shouldPushCsvField,
  shouldSkipInitialCsvSpace,
  startsWithCsvToken,
  textStdinNewlineError,
} from '@services/parsing/csv-read-state';
import { resolveDelimiter } from '@services/parsing/csv-sniff';

/**
 * Parses `QUOTE_STRINGS` and `QUOTE_NOTNULL` records with Python-compatible coercion.
 *
 * Unquoted fields are normalized according to the configured mode, including
 * exact empty/null handling and numeric conversion failures.
 *
 * @param {string} text - Prepared CSV source text.
 * @param {CsvDialectOptions} options - Effective reader dialect and quoting mode.
 * @returns {string[][]} Decoded and mode-normalized records in source order.
 * @throws {PositionedCsvParseError} When CSV syntax is invalid.
 * @throws {Error} When an unquoted numeric field cannot be converted.
 */
export const parseQuoteStringsRecords = (text: string, options: CsvDialectOptions): string[][] => {
  const source = text;
  if (source.length === 0) return [];

  const delimiter = resolveDelimiter(options, source);
  const quotechar = options.quotechar ?? '"';
  const escapechar = options.escapechar;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let fieldQuoted = false;
  let inQuotes = false;
  let afterClosingQuote = false;
  let fieldStart = true;
  let skipInitialSpaces = Boolean(options.skipInitialSpace);
  let skippedInitialSpace = false;
  let endedWithRecordDelimiter = false;

  const pushField = (sourceIndex: number) => {
    try {
      row.push(fieldQuoted ? field : quoteStringsNumberField(field));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throw new PositionedCsvParseError(error.message, rows, sourceIndex, { cause: error });
    }
    field = '';
    fieldQuoted = false;
    fieldStart = true;
    afterClosingQuote = false;
    skippedInitialSpace = false;
  };

  const pushRow = () => {
    rows.push(row);
    row = [];
    field = '';
    fieldQuoted = false;
    fieldStart = true;
    afterClosingQuote = false;
    skipInitialSpaces = Boolean(options.skipInitialSpace);
    skippedInitialSpace = false;
    endedWithRecordDelimiter = true;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source.charAt(index);
    if (shouldSkipInitialCsvSpace(skipInitialSpaces, character)) {
      skippedInitialSpace = true;
      continue;
    }
    skipInitialSpaces = false;

    const escaped = quoteStringsEscapedCharacter(
      afterClosingQuote,
      source,
      index,
      escapechar,
      options.stdinTextMode,
    );
    if (escaped) {
      field += escaped.character;
      index = escaped.nextIndex - 1;
      fieldStart = false;
      afterClosingQuote = false;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (inQuotes) {
      const quoted = scanQuoteStringsQuotedCharacter(
        source,
        index,
        character,
        quotechar,
        field,
        options,
      );
      index = quoted.index;
      field = quoted.field;
      inQuotes = quoted.inQuotes;
      afterClosingQuote = quoted.afterClosingQuote;
      fieldStart = false;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (shouldOpenCsvQuote(fieldStart, source, quotechar, index)) {
      inQuotes = true;
      fieldQuoted = true;
      afterClosingQuote = false;
      fieldStart = false;
      index += quotechar.length - 1;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (startsWithCsvToken(source, delimiter, index)) {
      pushField(index);
      skipInitialSpaces = Boolean(options.skipInitialSpace);
      index += delimiter.length - 1;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (isCsvLineBreak(character)) {
      if (isBareTextCarriageReturn(character, source[index + 1], options.stdinTextMode)) {
        throw textStdinNewlineError(rows, index);
      }
      if (shouldPushCsvField(skippedInitialSpace, isEmptyPendingRecord(row, field, fieldStart))) {
        pushField(index);
      }
      if (isCarriageReturnLineFeed(character, source[index + 1])) {
        index += 1;
      }
      pushRow();
      continue;
    }

    field += character;
    afterClosingQuote = false;
    fieldStart = false;
    endedWithRecordDelimiter = false;
  }

  if (hasPendingCsvRecord(endedWithRecordDelimiter, skippedInitialSpace, row, field)) {
    pushField(source.length);
    rows.push(row);
  }

  return rows;
};

const quoteStringsEscapedCharacter = (
  afterClosingQuote: boolean,
  source: string,
  index: number,
  escapechar: string | undefined,
  stdinTextMode: boolean | undefined,
): ReturnType<typeof escapedCsvCharacterAt> => {
  if (afterClosingQuote) return undefined;
  return escapedCsvCharacterAt(source, index, escapechar, stdinTextMode);
};

const scanQuoteStringsQuotedCharacter = (
  source: string,
  index: number,
  character: string,
  quotechar: string,
  field: string,
  options: CsvDialectOptions,
): { index: number; field: string; inQuotes: boolean; afterClosingQuote: boolean } => {
  if (startsWithCsvToken(source, quotechar, index)) {
    const nextIndex = index + quotechar.length;
    if (!options.noDoublequote && startsWithCsvToken(source, quotechar, nextIndex)) {
      return {
        index: nextIndex + quotechar.length - 1,
        field: field + quotechar,
        inQuotes: true,
        afterClosingQuote: false,
      };
    }
    return {
      index: nextIndex - 1,
      field,
      inQuotes: false,
      afterClosingQuote: !options.noDoublequote,
    };
  }
  if (isCsvLineBreak(character)) {
    const carriageReturnLineFeed = isCarriageReturnLineFeed(character, source[index + 1]);
    return {
      index: carriageReturnLineFeed ? index + 1 : index,
      field: field + embeddedCsvLineBreak(character, carriageReturnLineFeed, options.stdinTextMode),
      inQuotes: true,
      afterClosingQuote: false,
    };
  }
  return {
    index,
    field: field + character,
    inQuotes: true,
    afterClosingQuote: false,
  };
};

/**
 * Converts an unquoted `QUOTE_STRINGS` field to canonical floating-point text.
 *
 * @param {string} value - Unquoted field text.
 * @returns {string} Canonical numeric spelling, preserving an empty field.
 * @throws {Error} When non-empty text is not a supported numeric value.
 */
export const quoteStringsNumberField = (value: string): string => {
  if (value === '') {
    return '';
  }

  const number = parseNumericFloat(value);
  if (number === undefined) {
    throw new Error(`ValueError: could not convert string to float: ${stringRepr(value)}`);
  }
  return formatNumericFloat(number);
};
