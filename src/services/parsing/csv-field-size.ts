import { isBareTextCarriageReturn } from '@services/parsing/csv-read-state';
import type {
  CsvFieldSizeOptions,
  CsvFieldSizeScannerBehavior,
  CsvFieldSizeScanResult,
} from '@services/parsing/types';

export type {
  CsvFieldSizeOptions,
  CsvFieldSizeScannerBehavior,
  CsvFieldSizeScanResult,
} from '@services/parsing/types';

/**
 * Reports the first decoded field that exceeds the configured character limit.
 */
export class CsvFieldSizeLimitError extends Error {
  readonly completedRecords: number;
  readonly sourceIndex: number;

  /**
   * Creates a limit failure with parser progress for partial-result recovery.
   *
   * @param {string} message - Human-readable field-size failure.
   * @param {number} completedRecords - Records completed before the oversized field.
   * @param {number} sourceIndex - Zero-based source offset where scanning failed.
   */
  constructor(message: string, completedRecords: number, sourceIndex: number) {
    super(message);
    this.completedRecords = completedRecords;
    this.sourceIndex = sourceIndex;
  }
}

type FieldScanStep =
  | { kind: 'advance'; index: number }
  | { kind: 'wait' }
  | { kind: 'error'; result: CsvFieldSizeScanResult };

/**
 * Incrementally enforces the decoded CSV field-size limit across chunk boundaries.
 */
export class CsvFieldSizeScanner {
  readonly #options: CsvFieldSizeOptions;
  readonly #quotechar: string | undefined;
  readonly #escapechar: string | undefined;
  readonly #behavior: CsvFieldSizeScannerBehavior;
  #pending = '';
  #line: number;
  #fieldLength = 0;
  #fieldValue = '';
  #fieldQuoted = false;
  #inQuotes = false;
  #afterClosingQuote = false;
  #fieldStart = true;
  #skipInitialSpaces: boolean;
  #completedRecords = 0;
  #sourceIndex = 0;
  #atSourceStart = true;
  #error: Error | undefined;

  /**
   * Creates a stateful scanner for one CSV source.
   *
   * @param {CsvFieldSizeOptions} options - Dialect and decoded-character limit.
   * @param {number} startLine - One-based physical line assigned to the first chunk.
   * @param {CsvFieldSizeScannerBehavior} behavior - Compatibility behavior for edge cases.
   */
  public constructor(
    options: CsvFieldSizeOptions,
    startLine = 1,
    behavior: CsvFieldSizeScannerBehavior = {},
  ) {
    this.#options = options;
    this.#quotechar = options.quoting === 3 ? undefined : (options.quotechar ?? '"');
    this.#escapechar = options.escapechar;
    this.#behavior = behavior;
    this.#line = startLine;
    this.#skipInitialSpaces = Boolean(options.skipInitialSpace);
  }

  /**
   * Gets the one-based physical line where subsequent input begins.
   *
   * @returns {number} Next parser line after consumed input.
   */
  public get nextLine(): number {
    return this.#line;
  }

  /**
   * Reports whether the current chunk ends inside a quoted field.
   *
   * @returns {boolean} Whether a later chunk must resume quoted-field parsing.
   */
  public get inQuotedField(): boolean {
    return this.#inQuotes;
  }

  /**
   * Validates a non-final source chunk and returns its safely consumed prefix.
   *
   * @param {string} value - Next source chunk.
   * @returns {CsvFieldSizeScanResult} Consumable text or the first sticky limit error.
   */
  public write(value: string): CsvFieldSizeScanResult {
    this.#pending += value;
    return this.#scan(false);
  }

  /**
   * Validates the final source chunk and flushes buffered syntax tokens.
   *
   * @param {string} value - Optional final source chunk.
   * @returns {CsvFieldSizeScanResult} Remaining text or the first sticky limit error.
   */
  public end(value = ''): CsvFieldSizeScanResult {
    this.#pending += value;
    return this.#scan(true);
  }

  #scan(final: boolean): CsvFieldSizeScanResult {
    if (this.#error) return { output: '', error: this.#error };

    let index = 0;
    while (index < this.#pending.length) {
      const character = codePointAt(this.#pending, index);
      const nextIndex = index + character.length;
      const step = this.#scanCharacter(character, index, nextIndex, final);
      if (step.kind === 'wait') break;
      if (step.kind === 'error') return step.result;
      index = step.index;
    }

    if (final) {
      const error = this.#validateField();
      if (error) return this.#fail(index, error);
    }

    const output = this.#pending.slice(0, index);
    this.#pending = this.#pending.slice(index);
    return { output };
  }

  #scanCharacter(
    character: string,
    index: number,
    nextIndex: number,
    final: boolean,
  ): FieldScanStep {
    if (this.#consumeInitialBom(character)) return this.#advance(nextIndex);
    if (this.#consumeInitialSpace(character)) return this.#advance(nextIndex);
    this.#skipInitialSpaces = false;
    if (this.#isEscape(character)) return this.#scanEscape(character, index, nextIndex, final);
    if (this.#inQuotes) return this.#scanQuoted(character, index, nextIndex, final);
    if (this.#isOpeningQuote(character)) return this.#openQuote(character, nextIndex);
    if (character === this.#options.delimiter)
      return this.#scanDelimiter(character, index, nextIndex);
    if (character === '\r') return this.#scanCarriageReturn(character, index, nextIndex, final);
    if (character === '\n') return this.#scanLineFeed(character, index, nextIndex);
    return this.#scanRegularCharacter(character, index, nextIndex);
  }

  #consumeInitialBom(character: string): boolean {
    if (!this.#atSourceStart) return false;
    this.#atSourceStart = false;
    return character === '\uFEFF';
  }

  #consumeInitialSpace(character: string): boolean {
    if (!this.#skipInitialSpaces || character !== ' ') return false;
    this.#consumeSource(character);
    return true;
  }

  #isEscape(character: string): boolean {
    return (
      !this.#afterClosingQuote && this.#escapechar !== undefined && character === this.#escapechar
    );
  }

  #scanEscape(character: string, index: number, nextIndex: number, final: boolean): FieldScanStep {
    if (nextIndex === this.#pending.length && !final) return { kind: 'wait' };
    if (nextIndex === this.#pending.length) {
      const error = this.#appendFieldCharacter('\n');
      if (error) return this.#errorStep(index, error);
      this.#consumeSource(character);
      this.#finishEscapedCharacter();
      return this.#advance(nextIndex);
    }

    const escaped = codePointAt(this.#pending, nextIndex);
    const escapedNextIndex = nextIndex + escaped.length;
    if (escaped === '\r' && escapedNextIndex === this.#pending.length && !final) {
      return { kind: 'wait' };
    }
    this.#consumeSource(character);
    const value = this.#options.stdinTextMode === true && escaped === '\r' ? '\n' : escaped;
    const error = this.#appendFieldCharacter(value);
    if (error) return this.#errorStep(nextIndex, error);
    this.#consumeSource(escaped);
    if (escaped === '\n' || (escaped === '\r' && this.#pending[escapedNextIndex] !== '\n')) {
      this.#line += 1;
    }
    this.#finishEscapedCharacter();
    return this.#advance(escapedNextIndex);
  }

  #finishEscapedCharacter(): void {
    this.#fieldStart = false;
    this.#afterClosingQuote = false;
  }

  #scanQuoted(character: string, index: number, nextIndex: number, final: boolean): FieldScanStep {
    if (character === this.#quotechar)
      return this.#scanQuotedQuote(character, index, nextIndex, final);
    if (character === '\n' || character === '\r') {
      return this.#scanQuotedLineBreak(character, index, nextIndex, final);
    }
    const error = this.#appendFieldCharacter(character);
    if (error) return this.#errorStep(index, error);
    this.#consumeSource(character);
    return this.#advance(nextIndex);
  }

  #scanQuotedQuote(
    character: string,
    index: number,
    nextIndex: number,
    final: boolean,
  ): FieldScanStep {
    if (!this.#options.noDoublequote && nextIndex === this.#pending.length && !final) {
      return { kind: 'wait' };
    }
    if (
      !this.#options.noDoublequote &&
      this.#pending.startsWith(this.#quotechar as string, nextIndex)
    ) {
      const error = this.#appendFieldCharacter(character);
      if (error) return this.#errorStep(index, error);
      this.#consumeSource(`${character}${this.#quotechar as string}`);
      return this.#advance(nextIndex + (this.#quotechar as string).length);
    }
    this.#inQuotes = false;
    this.#afterClosingQuote = !this.#options.noDoublequote;
    this.#fieldStart = false;
    this.#consumeSource(character);
    return this.#advance(nextIndex);
  }

  #scanQuotedLineBreak(
    character: string,
    index: number,
    nextIndex: number,
    final: boolean,
  ): FieldScanStep {
    if (character === '\r' && nextIndex === this.#pending.length && !final) return { kind: 'wait' };
    const value = this.#options.stdinTextMode === true && character === '\r' ? '\n' : character;
    const firstError = this.#appendFieldCharacter(value);
    if (firstError) return this.#errorStep(index, firstError);
    this.#consumeSource(character);
    let resolvedIndex = nextIndex;
    if (character === '\r' && this.#pending[resolvedIndex] === '\n') {
      const secondError = this.#appendFieldCharacter('\n');
      if (secondError) return this.#errorStep(index, secondError);
      this.#consumeSource('\n');
      resolvedIndex += 1;
    }
    this.#line += 1;
    return this.#advance(resolvedIndex);
  }

  #isOpeningQuote(character: string): boolean {
    return this.#quotechar !== undefined && this.#fieldStart && character === this.#quotechar;
  }

  #openQuote(character: string, nextIndex: number): FieldScanStep {
    this.#inQuotes = true;
    this.#fieldQuoted = true;
    this.#afterClosingQuote = false;
    this.#fieldStart = false;
    this.#consumeSource(character);
    return this.#advance(nextIndex);
  }

  #scanDelimiter(character: string, index: number, nextIndex: number): FieldScanStep {
    const error = this.#validateField();
    if (error) return this.#errorStep(index, error);
    this.#consumeSource(character);
    this.#resetField();
    return this.#advance(nextIndex);
  }

  #scanCarriageReturn(
    character: string,
    index: number,
    nextIndex: number,
    final: boolean,
  ): FieldScanStep {
    if (nextIndex === this.#pending.length && !final) return { kind: 'wait' };
    if (
      isBareTextCarriageReturn(
        character,
        this.#pending[nextIndex],
        this.#behavior.rejectBareCarriageReturn,
      )
    ) {
      return this.#errorStep(index, textStdinNewlineError());
    }
    const error = this.#validateField();
    if (error) return this.#errorStep(index, error);
    this.#consumeSource(character);
    let resolvedIndex = nextIndex;
    if (this.#pending[resolvedIndex] === '\n') {
      this.#consumeSource('\n');
      resolvedIndex += 1;
    }
    this.#finishRecord();
    return this.#advance(resolvedIndex);
  }

  #scanLineFeed(character: string, index: number, nextIndex: number): FieldScanStep {
    const error = this.#validateField();
    if (error) return this.#errorStep(index, error);
    this.#consumeSource(character);
    this.#finishRecord();
    return this.#advance(nextIndex);
  }

  #scanRegularCharacter(character: string, index: number, nextIndex: number): FieldScanStep {
    const error = this.#appendFieldCharacter(character);
    if (error) return this.#errorStep(index, error);
    this.#consumeSource(character);
    this.#fieldStart = false;
    this.#afterClosingQuote = false;
    return this.#advance(nextIndex);
  }

  #advance(index: number): FieldScanStep {
    return { kind: 'advance', index };
  }

  #errorStep(index: number, error: Error): FieldScanStep {
    return { kind: 'error', result: this.#fail(index, error) };
  }

  #appendFieldCharacter(character: string): Error | undefined {
    this.#fieldLength += 1;
    const limit = this.#options.maxfieldsize;
    if (limit !== undefined && this.#fieldLength > limit) {
      return fieldSizeLimitError(limit, this.#line, this.#completedRecords, this.#sourceIndex);
    }
    if (this.#behavior.validateField) this.#fieldValue += character;
    return undefined;
  }

  #validateField(): Error | undefined {
    if (!this.#behavior.validateField) return undefined;
    try {
      this.#behavior.validateField(this.#fieldValue, this.#fieldQuoted);
      return undefined;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  }

  #consumeSource(value: string): void {
    this.#sourceIndex += value.length;
  }

  #resetField(): void {
    this.#fieldLength = 0;
    this.#fieldValue = '';
    this.#fieldQuoted = false;
    this.#inQuotes = false;
    this.#afterClosingQuote = false;
    this.#fieldStart = true;
    this.#skipInitialSpaces = Boolean(this.#options.skipInitialSpace);
  }

  #finishRecord(): void {
    this.#completedRecords += 1;
    this.#line += 1;
    this.#resetField();
  }

  #fail(index: number, error: Error): CsvFieldSizeScanResult {
    const output = this.#pending.slice(0, index);
    this.#pending = '';
    this.#error = error;
    return { output, error };
  }
}

/**
 * Enforce the decoded CSV field-size limit and return the next physical line.
 * The returned line lets record-at-a-time parsers retain reader-relative line state.
 *
 * @param {string} source - Complete normalized CSV source.
 * @param {CsvFieldSizeOptions} options - Dialect and decoded-character limit.
 * @param {number} startLine - One-based physical line assigned to source start.
 * @returns {number} One-based physical line after the consumed source.
 * @throws {CsvFieldSizeLimitError} When any decoded field exceeds the limit.
 */
export const enforceCsvFieldSizeLimit = (
  source: string,
  options: CsvFieldSizeOptions,
  startLine = 1,
): number => {
  const scanner = new CsvFieldSizeScanner(options, startLine);
  const result = scanner.end(source);
  if (result.error) throw result.error;
  return scanner.nextLine;
};

const codePointAt = (source: string, index: number): string => {
  return String.fromCodePoint(source.codePointAt(index) as number);
};

const textStdinNewlineError = (): Error => {
  return new Error(
    "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?",
  );
};

const fieldSizeLimitError = (
  limit: number,
  line: number,
  completedRecords: number,
  sourceIndex: number,
): CsvFieldSizeLimitError => {
  const originalLimit = Error.stackTraceLimit;
  Error.stackTraceLimit = originalLimit + 6;
  let error: CsvFieldSizeLimitError;
  try {
    error = new CsvFieldSizeLimitError(
      `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${limit} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.`,
      completedRecords,
      sourceIndex,
    );
  } finally {
    Error.stackTraceLimit = originalLimit;
  }
  if (error.stack) error.stack = compactFieldScannerStack(error.stack, originalLimit);
  return error;
};

const compactFieldScannerStack = (stack: string, limit: number): string => {
  const transitionFrame =
    /\s#(?:appendFieldCharacter|scanCharacter|scanEscape|scanQuoted(?:Quote|LineBreak)?|scanRegularCharacter)\s/;
  const lines = stack.split('\n');
  return [
    lines[0],
    ...lines
      .slice(1)
      .filter((line) => !transitionFrame.test(line))
      .slice(0, limit),
  ].join('\n');
};
