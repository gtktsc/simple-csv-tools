import { PositionedCsvParseError } from '@services/parsing/csv-errors';

/**
 * Reports whether a parser character is the CSV initial-space character.
 *
 * @param {string} character - Character to inspect.
 * @returns {boolean} Whether the character is an ASCII space.
 */
export const isCsvSpace = (character: string): boolean => character === ' ';

/**
 * Applies the dialect's initial-space rule at the start of a field.
 *
 * @param {boolean} skipInitialSpaces - Whether initial spaces are ignorable.
 * @param {string} character - Current source character.
 * @returns {boolean} Whether the parser should consume the character.
 */
export const shouldSkipInitialCsvSpace = (skipInitialSpaces: boolean, character: string): boolean =>
  skipInitialSpaces && isCsvSpace(character);

/**
 * Matches a non-empty CSV syntax token at a source offset.
 *
 * @param {string} source - Complete normalized input text.
 * @param {string} token - Delimiter or quoting token to match.
 * @param {number} index - Zero-based source offset.
 * @returns {boolean} Whether the token starts at the offset.
 */
export const startsWithCsvToken = (source: string, token: string, index: number): boolean =>
  token.length > 0 && source.startsWith(token, index);

/**
 * Narrows a character to a recognized CSV line-break marker.
 *
 * @param {string} character - Character to inspect.
 * @returns {boolean} Whether the character is carriage return or line feed.
 */
export const isCsvLineBreak = (character: string): character is '\n' | '\r' =>
  character === '\n' || character === '\r';

/**
 * Detects an interior bare carriage return that stdin text mode treats as data.
 *
 * @param {string} character - Current source character.
 * @param {string | undefined} nextCharacter - Following source character, if present.
 * @param {boolean | undefined} stdinTextMode - Whether stdin newline compatibility is active.
 * @returns {boolean} Whether the carriage return belongs to field text.
 */
export const isBareTextCarriageReturn = (
  character: string,
  nextCharacter: string | undefined,
  stdinTextMode: boolean | undefined,
): boolean =>
  character === '\r' &&
  Boolean(stdinTextMode) &&
  nextCharacter !== undefined &&
  nextCharacter !== '\n';

/**
 * Detects the two-character CRLF record separator.
 *
 * @param {string} character - Current source character.
 * @param {string | undefined} nextCharacter - Following source character, if present.
 * @returns {boolean} Whether the characters begin a CRLF pair.
 */
export const isCarriageReturnLineFeed = (
  character: string,
  nextCharacter: string | undefined,
): boolean => character === '\r' && nextCharacter === '\n';

/**
 * Determines whether a quote token opens a quoted field at the current offset.
 *
 * @param {boolean} fieldStart - Whether no field content has been consumed.
 * @param {string} source - Complete normalized input text.
 * @param {string} quotechar - Configured quote token.
 * @param {number} index - Zero-based source offset.
 * @returns {boolean} Whether quoted-field parsing should begin.
 */
export const shouldOpenCsvQuote = (
  fieldStart: boolean,
  source: string,
  quotechar: string,
  index: number,
): boolean => fieldStart && startsWithCsvToken(source, quotechar, index);

/**
 * Preserves a field when whitespace was skipped or record content exists.
 *
 * @param {boolean} skippedInitialSpace - Whether leading field space was consumed.
 * @param {boolean} emptyPendingRecord - Whether the pending record has no data.
 * @returns {boolean} Whether the pending field must be appended to the record.
 */
export const shouldPushCsvField = (
  skippedInitialSpace: boolean,
  emptyPendingRecord: boolean,
): boolean => skippedInitialSpace || !emptyPendingRecord;

/**
 * Removes a leading Unicode byte-order mark from CSV source text.
 *
 * @param {string} text - Original or normalized CSV source.
 * @returns {string} Source without one leading BOM.
 */
export const csvSource = (text: string): string => {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
};

/**
 * Reports whether a parser state contains no material for a pending record.
 *
 * @param {readonly string[]} row - Fields already completed for the record.
 * @param {string} field - Current decoded field text.
 * @param {boolean} fieldStart - Whether the current field has consumed no syntax.
 * @returns {boolean} Whether end-of-input should omit the pending record.
 */
export const isEmptyPendingRecord = (
  row: readonly string[],
  field: string,
  fieldStart = true,
): boolean => {
  return row.length === 0 && field.length === 0 && fieldStart;
};

/**
 * Creates the positional error used for bare newlines in stdin text mode.
 *
 * @param {readonly string[][]} records - Records completed before the newline.
 * @param {number} sourceIndex - Zero-based offset of the invalid newline.
 * @returns {Error} Parse error retaining records and source position.
 */
export const textStdinNewlineError = (records: readonly string[][], sourceIndex: number): Error => {
  return new PositionedCsvParseError(
    "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
    records,
    sourceIndex,
  );
};

/**
 * Decodes one escape sequence while preserving source-index progress.
 *
 * @param {string} source - Complete prepared CSV source.
 * @param {number} index - Zero-based candidate escape offset.
 * @param {string | undefined} escapechar - Configured escape character.
 * @param {boolean | undefined} stdinTextMode - Stdin newline compatibility mode.
 * @returns {{ character: string; nextIndex: number } | undefined} Decoded character and next offset, or undefined without a match.
 */
export const escapedCsvCharacterAt = (
  source: string,
  index: number,
  escapechar: string | undefined,
  stdinTextMode: boolean | undefined,
): { character: string; nextIndex: number } | undefined => {
  if (!escapechar || !source.startsWith(escapechar, index)) {
    return undefined;
  }

  const escapedIndex = index + escapechar.length;
  if (escapedIndex === source.length) {
    return { character: '\n', nextIndex: escapedIndex };
  }

  const sourceCharacter = String.fromCodePoint(source.codePointAt(escapedIndex) as number);
  const character = stdinTextMode === true && sourceCharacter === '\r' ? '\n' : sourceCharacter;
  return { character, nextIndex: escapedIndex + sourceCharacter.length };
};

/**
 * Normalizes a physical line break embedded inside a quoted field.
 *
 * @param {'\n' | '\r'} character - First physical line-break character.
 * @param {boolean} carriageReturnLineFeed - Whether the source contains a CRLF pair.
 * @param {boolean | undefined} stdinTextMode - Newline compatibility mode.
 * @returns {string} Field text representing the embedded line break.
 */
export const embeddedCsvLineBreak = (
  character: '\n' | '\r',
  carriageReturnLineFeed: boolean,
  stdinTextMode: boolean | undefined,
): string => {
  if (stdinTextMode === undefined) {
    return carriageReturnLineFeed ? '\r\n' : character;
  }
  if (stdinTextMode && carriageReturnLineFeed) {
    return '\n\n';
  }
  return '\n';
};

/**
 * Determines whether end-of-input contains a logical record to emit.
 *
 * @param {boolean} endedWithRecordDelimiter - Whether the source ended after a separator.
 * @param {boolean} skippedInitialSpace - Whether pending leading space was consumed.
 * @param {readonly string[]} row - Fields already completed for the record.
 * @param {string} field - Current decoded field text.
 * @returns {boolean} Whether the pending record contains meaningful parser state.
 */
export const hasPendingCsvRecord = (
  endedWithRecordDelimiter: boolean,
  skippedInitialSpace: boolean,
  row: readonly string[],
  field: string,
): boolean => {
  return !endedWithRecordDelimiter || skippedInitialSpace || field.length > 0 || row.length > 0;
};
