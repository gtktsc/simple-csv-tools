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
 * Parses records with quoting enabled but doubled quote characters disabled.
 *
 * @param {string} text - Prepared CSV source text.
 * @param {CsvDialectOptions} options - Effective reader dialect and escape character.
 * @returns {string[][]} Decoded records in source order.
 * @throws {PositionedCsvParseError} When strict or stdin newline rules are violated.
 */
export const parseNoDoubleQuoteRecords = (text: string, options: CsvDialectOptions): string[][] => {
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
  let fieldStart = true;
  let skipInitialSpaces = Boolean(options.skipInitialSpace);
  let skippedInitialSpace = false;
  let endedWithRecordDelimiter = false;

  const pushRow = () => {
    rows.push(row);
    row = [];
    field = '';
    fieldStart = true;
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

    const escaped = escapedCsvCharacterAt(source, index, escapechar, options.stdinTextMode);
    if (escaped) {
      field += escaped.character;
      index = escaped.nextIndex - 1;
      fieldStart = false;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (inQuotes) {
      const quoted = scanNoDoubleQuoteCharacter(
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
      fieldStart = false;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (shouldOpenCsvQuote(fieldStart, source, quotechar, index)) {
      inQuotes = true;
      fieldStart = false;
      index += quotechar.length - 1;
      endedWithRecordDelimiter = false;
      continue;
    }

    if (startsWithCsvToken(source, delimiter, index)) {
      row.push(field);
      field = '';
      fieldStart = true;
      skippedInitialSpace = false;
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
        row.push(field);
      }
      if (isCarriageReturnLineFeed(character, source[index + 1])) {
        index += 1;
      }
      pushRow();
      continue;
    }

    field += character;
    fieldStart = false;
    endedWithRecordDelimiter = false;
  }

  if (hasPendingCsvRecord(endedWithRecordDelimiter, skippedInitialSpace, row, field)) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};

const scanNoDoubleQuoteCharacter = (
  source: string,
  index: number,
  character: string,
  quotechar: string,
  field: string,
  stdinTextMode: boolean | undefined,
): { index: number; field: string; inQuotes: boolean } => {
  if (startsWithCsvToken(source, quotechar, index)) {
    return { index: index + quotechar.length - 1, field, inQuotes: false };
  }
  if (isCsvLineBreak(character)) {
    const carriageReturnLineFeed = isCarriageReturnLineFeed(character, source[index + 1]);
    return {
      index: carriageReturnLineFeed ? index + 1 : index,
      field: field + embeddedCsvLineBreak(character, carriageReturnLineFeed, stdinTextMode),
      inQuotes: true,
    };
  }
  return { index, field: field + character, inQuotes: true };
};
