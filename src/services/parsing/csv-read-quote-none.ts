import type { CsvDialectOptions } from '@csv-types/csv';
import {
  escapedCsvCharacterAt,
  hasPendingCsvRecord,
  isBareTextCarriageReturn,
  isCarriageReturnLineFeed,
  isCsvLineBreak,
  isCsvSpace,
  isEmptyPendingRecord,
  startsWithCsvToken,
  textStdinNewlineError,
} from '@services/parsing/csv-read-state';
import { resolveDelimiter } from '@services/parsing/csv-sniff';

/**
 * Parses records with quote characters treated as ordinary field text.
 *
 * @param {string} text - Prepared CSV source text.
 * @param {CsvDialectOptions} options - Effective delimiter, escape, and newline rules.
 * @returns {string[][]} Decoded records in source order.
 * @throws {PositionedCsvParseError} When stdin newline rules are violated.
 */
export const parseQuoteNoneRecords = (text: string, options: CsvDialectOptions): string[][] => {
  const source = text;
  if (source.length === 0) {
    return [];
  }

  const delimiter = resolveDelimiter(options, source);
  const escapechar = options.escapechar;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let endedWithRecordDelimiter = false;
  let skipInitialSpaces = Boolean(options.skipInitialSpace);
  let skippedInitialSpace = false;

  const pushRow = () => {
    rows.push(row);
    row = [];
    field = '';
    skipInitialSpaces = Boolean(options.skipInitialSpace);
    skippedInitialSpace = false;
    endedWithRecordDelimiter = true;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source.charAt(index);
    if (skipInitialSpaces && isCsvSpace(character)) {
      skippedInitialSpace = true;
      continue;
    }
    skipInitialSpaces = false;

    const escaped = escapedCsvCharacterAt(source, index, escapechar, options.stdinTextMode);
    if (escaped) {
      field += escaped.character;
      index = escaped.nextIndex - 1;
      endedWithRecordDelimiter = false;
      continue;
    }
    if (startsWithCsvToken(source, delimiter, index)) {
      row.push(field);
      field = '';
      skippedInitialSpace = false;
      index += delimiter.length - 1;
      skipInitialSpaces = Boolean(options.skipInitialSpace);
      endedWithRecordDelimiter = false;
      continue;
    }
    if (isCsvLineBreak(character)) {
      if (isBareTextCarriageReturn(character, source[index + 1], options.stdinTextMode)) {
        throw textStdinNewlineError(rows, index);
      }
      if (skippedInitialSpace || !isEmptyPendingRecord(row, field)) {
        row.push(field);
      }
      if (isCarriageReturnLineFeed(character, source[index + 1])) {
        index += 1;
      }
      pushRow();
      continue;
    }

    field += character;
    endedWithRecordDelimiter = false;
  }

  if (hasPendingCsvRecord(endedWithRecordDelimiter, skippedInitialSpace, row, field)) {
    row.push(field);
    rows.push(row);
  }

  return rows;
};
