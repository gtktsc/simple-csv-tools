import type { CsvDialectOptions } from '@csv-types/csv';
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
 * Parses records using standard CSV quoting and double-quote escaping.
 *
 * @param {string} text - Prepared CSV source text.
 * @param {CsvDialectOptions} options - Effective reader dialect.
 * @returns {string[][]} Decoded records in source order.
 * @throws {PositionedCsvParseError} When strict or stdin newline rules are violated.
 */
export const parseDefaultRecords = (text: string, options: CsvDialectOptions): string[][] => {
  const source = text;
  if (source.length === 0) {
    return [];
  }

  const delimiter = resolveDelimiter(options, source);
  const quotechar = options.quotechar ?? '"';
  const escapechar = options.escapechar;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let afterClosingQuote = false;
  let fieldStart = true;
  let skipInitialSpaces = Boolean(options.skipInitialSpace);
  let skippedInitialSpace = false;
  let endedWithRecordDelimiter = false;

  const pushField = () => {
    row.push(field);
    field = '';
    fieldStart = true;
    afterClosingQuote = false;
    skippedInitialSpace = false;
  };

  const pushRow = () => {
    rows.push(row);
    row = [];
    field = '';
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

    const escaped = defaultEscapedCharacter(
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
      const quoted = scanDefaultQuotedCharacter(
        source,
        index,
        character,
        quotechar,
        field,
        options.stdinTextMode,
      );
      index = quoted.index;
      field = quoted.field;
      inQuotes = quoted.inQuotes;
      afterClosingQuote = quoted.afterClosingQuote;
      fieldStart = quoted.fieldStart;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (shouldOpenCsvQuote(fieldStart, source, quotechar, index)) {
      inQuotes = true;
      afterClosingQuote = false;
      fieldStart = false;
      index += quotechar.length - 1;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (startsWithCsvToken(source, delimiter, index)) {
      pushField();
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
        pushField();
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
    pushField();
    rows.push(row);
  }

  return rows;
};

const defaultEscapedCharacter = (
  afterClosingQuote: boolean,
  source: string,
  index: number,
  escapechar: string | undefined,
  stdinTextMode: boolean | undefined,
): ReturnType<typeof escapedCsvCharacterAt> => {
  if (afterClosingQuote) return undefined;
  return escapedCsvCharacterAt(source, index, escapechar, stdinTextMode);
};

type DefaultQuotedStep = {
  index: number;
  field: string;
  inQuotes: boolean;
  afterClosingQuote: boolean;
  fieldStart: boolean;
};

const scanDefaultQuotedCharacter = (
  source: string,
  index: number,
  character: string,
  quotechar: string,
  field: string,
  stdinTextMode: boolean | undefined,
): DefaultQuotedStep => {
  if (startsWithCsvToken(source, quotechar, index)) {
    const nextIndex = index + quotechar.length;
    if (startsWithCsvToken(source, quotechar, nextIndex)) {
      return {
        index: nextIndex + quotechar.length - 1,
        field: field + quotechar,
        inQuotes: true,
        afterClosingQuote: false,
        fieldStart: false,
      };
    }
    return {
      index: nextIndex - 1,
      field,
      inQuotes: false,
      afterClosingQuote: true,
      fieldStart: false,
    };
  }
  if (isCsvLineBreak(character)) {
    const carriageReturnLineFeed = isCarriageReturnLineFeed(character, source[index + 1]);
    return {
      index: carriageReturnLineFeed ? index + 1 : index,
      field: field + embeddedCsvLineBreak(character, carriageReturnLineFeed, stdinTextMode),
      inQuotes: true,
      afterClosingQuote: false,
      fieldStart: false,
    };
  }
  return {
    index,
    field: field + character,
    inQuotes: true,
    afterClosingQuote: false,
    fieldStart: false,
  };
};
