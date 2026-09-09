import type { CsvDialectOptions } from '@services/parsing/csv';
import { isBareTextCarriageReturn } from '@services/parsing/csv-read-state';
import type { CsvRecordBoundary } from '@services/parsing/types';

export type { CsvRecordBoundary } from '@services/parsing/types';

type BoundaryScanStep =
  | { kind: 'advance'; index: number; record?: CsvRecordBoundary }
  | { kind: 'wait' };

/**
 * Splits CSV input into logical records without decoding their fields.
 */
export class CsvRecordBoundaryScanner {
  readonly #delimiter: string;
  readonly #quotechar: string | undefined;
  readonly #escapechar: string | undefined;
  readonly #noDoublequote: boolean;
  readonly #skipInitialSpace: boolean;
  readonly #stdinTextMode: boolean;
  #pending = '';
  #raw = '';
  #inQuotes = false;
  #afterClosingQuote = false;
  #fieldStart = true;
  #skipInitialSpaces: boolean;
  #atSourceStart = true;
  #recordHasContent = false;

  /**
   * Creates a stateful boundary scanner for one dialect.
   *
   * @param {CsvDialectOptions} options - Quoting, escaping, and whitespace rules.
   * @param {string} delimiter - Effective field delimiter.
   */
  public constructor(options: CsvDialectOptions, delimiter: string) {
    this.#delimiter = delimiter;
    this.#quotechar = options.quoting === 3 ? undefined : (options.quotechar ?? '"');
    this.#escapechar = options.escapechar;
    this.#noDoublequote = Boolean(options.noDoublequote);
    this.#skipInitialSpace = Boolean(options.skipInitialSpace);
    this.#stdinTextMode = options.stdinTextMode === true;
    this.#skipInitialSpaces = this.#skipInitialSpace;
  }

  /**
   * Consumes a non-final chunk and emits only complete logical records.
   *
   * @param {string} value - Next source chunk.
   * @returns {CsvRecordBoundary[]} Complete records found before a partial suffix.
   */
  public write(value: string): CsvRecordBoundary[] {
    this.#pending += value;
    return this.#scan(false);
  }

  /**
   * Consumes the final chunk and emits any unterminated final record.
   *
   * @param {string} value - Final source chunk.
   * @returns {CsvRecordBoundary[]} Complete and terminal logical records.
   */
  public end(value: string): CsvRecordBoundary[] {
    this.#pending += value;
    return this.#scan(true);
  }

  #scan(final: boolean): CsvRecordBoundary[] {
    const records: CsvRecordBoundary[] = [];
    let index = 0;

    while (index < this.#pending.length) {
      const character = characterAt(this.#pending, index);
      const nextIndex = index + character.length;
      const step = this.#scanCharacter(character, nextIndex, final);
      if (step.kind === 'wait') break;
      index = step.index;
      if (step.record) records.push(step.record);
    }

    this.#pending = this.#pending.slice(index);
    if (final && this.#recordHasContent) {
      records.push(this.#emitRecord(false));
    }
    return records;
  }

  #scanCharacter(character: string, nextIndex: number, final: boolean): BoundaryScanStep {
    if (this.#consumeInitialBom(character)) return this.#advance(nextIndex);
    this.#recordHasContent = true;
    if (this.#consumeInitialSpace(character)) return this.#advance(nextIndex);
    this.#skipInitialSpaces = false;
    if (this.#isEscape(character)) return this.#scanEscape(character, nextIndex, final);
    if (this.#inQuotes) return this.#scanQuoted(character, nextIndex, final);
    if (this.#isOpeningQuote(character)) return this.#openQuote(character, nextIndex);
    if (character === this.#delimiter) return this.#consumeDelimiter(character, nextIndex);
    if (character === '\r') return this.#consumeCarriageReturn(character, nextIndex, final);
    if (character === '\n') return this.#consumeLineFeed(character, nextIndex);
    return this.#consumeRegularCharacter(character, nextIndex);
  }

  #consumeInitialBom(character: string): boolean {
    if (!this.#atSourceStart) return false;
    this.#atSourceStart = false;
    if (character !== '\uFEFF') return false;
    this.#raw += character;
    return true;
  }

  #consumeInitialSpace(character: string): boolean {
    if (!this.#skipInitialSpaces || character !== ' ') return false;
    this.#raw += character;
    return true;
  }

  #isEscape(character: string): boolean {
    return (
      !this.#afterClosingQuote && this.#escapechar !== undefined && character === this.#escapechar
    );
  }

  #scanEscape(character: string, nextIndex: number, final: boolean): BoundaryScanStep {
    if (nextIndex === this.#pending.length && !final) return { kind: 'wait' };
    if (nextIndex === this.#pending.length)
      return this.#consumeRegularCharacter(character, nextIndex);
    const escaped = characterAt(this.#pending, nextIndex);
    this.#raw += character + escaped;
    this.#fieldStart = false;
    this.#afterClosingQuote = false;
    return this.#advance(nextIndex + escaped.length);
  }

  #scanQuoted(character: string, nextIndex: number, final: boolean): BoundaryScanStep {
    if (character !== this.#quotechar) {
      this.#raw += character;
      return this.#advance(nextIndex);
    }
    if (!this.#noDoublequote && nextIndex === this.#pending.length && !final) {
      return { kind: 'wait' };
    }
    if (!this.#noDoublequote && this.#pending.startsWith(this.#quotechar, nextIndex)) {
      this.#raw += character + this.#quotechar;
      return this.#advance(nextIndex + this.#quotechar.length);
    }
    this.#inQuotes = false;
    this.#afterClosingQuote = !this.#noDoublequote;
    this.#fieldStart = false;
    this.#raw += character;
    return this.#advance(nextIndex);
  }

  #isOpeningQuote(character: string): boolean {
    return this.#quotechar !== undefined && this.#fieldStart && character === this.#quotechar;
  }

  #openQuote(character: string, nextIndex: number): BoundaryScanStep {
    this.#raw += character;
    this.#inQuotes = true;
    this.#afterClosingQuote = false;
    this.#fieldStart = false;
    return this.#advance(nextIndex);
  }

  #consumeDelimiter(character: string, nextIndex: number): BoundaryScanStep {
    this.#raw += character;
    this.#fieldStart = true;
    this.#afterClosingQuote = false;
    this.#skipInitialSpaces = this.#skipInitialSpace;
    return this.#advance(nextIndex);
  }

  #consumeCarriageReturn(character: string, nextIndex: number, final: boolean): BoundaryScanStep {
    if (nextIndex === this.#pending.length && !final) return { kind: 'wait' };
    if (isBareTextCarriageReturn(character, this.#pending[nextIndex], this.#stdinTextMode)) {
      return this.#consumeRegularCharacter(character, nextIndex);
    }
    this.#raw += character;
    let resolvedIndex = nextIndex;
    if (this.#pending[resolvedIndex] === '\n') {
      this.#raw += '\n';
      resolvedIndex += 1;
    }
    return this.#advance(resolvedIndex, this.#emitRecord(true));
  }

  #consumeLineFeed(character: string, nextIndex: number): BoundaryScanStep {
    this.#raw += character;
    return this.#advance(nextIndex, this.#emitRecord(true));
  }

  #consumeRegularCharacter(character: string, nextIndex: number): BoundaryScanStep {
    this.#raw += character;
    this.#fieldStart = false;
    this.#afterClosingQuote = false;
    return this.#advance(nextIndex);
  }

  #advance(index: number, record?: CsvRecordBoundary): BoundaryScanStep {
    return record ? { kind: 'advance', index, record } : { kind: 'advance', index };
  }

  #emitRecord(terminated: boolean): CsvRecordBoundary {
    const physicalLineBreaks = countPhysicalLineBreaks(this.#raw);
    const record = {
      raw: this.#raw,
      lineSpan:
        physicalLineBreaks +
        (terminated || this.#raw.endsWith('\n') || this.#raw.endsWith('\r') ? 0 : 1),
    };
    this.#raw = '';
    this.#inQuotes = false;
    this.#afterClosingQuote = false;
    this.#fieldStart = true;
    this.#skipInitialSpaces = this.#skipInitialSpace;
    this.#recordHasContent = false;
    return record;
  }
}

/**
 * Splits a complete CSV source into raw logical records and physical-line spans.
 *
 * @param {string} source - Complete normalized CSV source.
 * @param {CsvDialectOptions} options - Quoting, escaping, and whitespace rules.
 * @param {string} delimiter - Effective field delimiter.
 * @returns {CsvRecordBoundary[]} Ordered records retaining their original syntax.
 */
export const scanCsvRecordBoundaries = (
  source: string,
  options: CsvDialectOptions,
  delimiter: string,
): CsvRecordBoundary[] => {
  return new CsvRecordBoundaryScanner(options, delimiter).end(source);
};

const characterAt = (source: string, index: number): string => {
  return String.fromCodePoint(source.codePointAt(index) as number);
};

const countPhysicalLineBreaks = (source: string): number => {
  let count = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\r') {
      count += 1;
      if (source[index + 1] === '\n') index += 1;
    } else if (source[index] === '\n') {
      count += 1;
    }
  }
  return count;
};
