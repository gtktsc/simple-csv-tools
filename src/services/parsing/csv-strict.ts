import { StringDecoder } from 'node:string_decoder';

import type { CsvDialectOptions } from '@csv-types/csv';
import { CsvParseError } from '@services/parsing/csv-errors';

type ScannerState = 'start' | 'plain' | 'quoted' | 'closed';

/**
 * Checks the structure of CSV text that the tolerant parser would accept.
 *
 * It reports a quoted cell that never ends, text after a closing quote, and a
 * record whose cell count differs from the first record.
 */
export class StrictCsvScanner {
  readonly #delimiter: string;
  readonly #quote: string | undefined;
  readonly #escape: string | undefined;
  readonly #doubleQuote: boolean;
  readonly #skipInitialSpace: boolean;
  #state: ScannerState = 'start';
  #line: number;
  #recordLine: number;
  #quoteLine = 0;
  #cells = 1;
  #width: number | undefined;
  #sourceStart = true;
  #hasContent = false;
  #escaped = false;
  #afterCarriageReturn = false;

  /**
   * Creates a scanner for one document.
   *
   * @param {CsvDialectOptions} options - Quote, escape, and skipped-line rules.
   * @param {string} delimiter - Effective one-character delimiter.
   */
  public constructor(options: CsvDialectOptions, delimiter: string) {
    this.#delimiter = delimiter;
    this.#quote = options.quoting === 3 ? undefined : (options.quotechar ?? '"');
    this.#escape = options.escapechar;
    this.#doubleQuote = options.noDoublequote !== true;
    this.#skipInitialSpace = options.skipInitialSpace === true;
    this.#line = 1 + Math.max(0, options.skipLines ?? 0);
    this.#recordLine = this.#line;
  }

  /**
   * Scans the next part of the document.
   *
   * @param {string} text - Decoded text without split surrogate pairs.
   * @returns {void}
   * @throws {CsvParseError} When the text breaks a structural rule.
   */
  public write(text: string): void {
    for (const character of text) {
      const byteOrderMark = this.#sourceStart && character === '\uFEFF';
      this.#sourceStart = false;
      if (!byteOrderMark) this.#next(character);
    }
  }

  /**
   * Checks the final record after the last chunk.
   *
   * @returns {void}
   * @throws {CsvParseError} When a quoted cell is still open or the last record is ragged.
   */
  public end(): void {
    if (this.#state === 'quoted') {
      throw strictError(
        `the quoted cell that starts on line ${this.#quoteLine} is never closed`,
        this.#quoteLine,
      );
    }
    this.#endRecord();
  }

  #next(character: string): void {
    const lineBreak = this.#countLineBreak(character);
    if (this.#escaped) {
      this.#escaped = false;
      this.#afterCarriageReturn = false;
      return;
    }
    if (character === this.#escape && this.#state !== 'closed') {
      this.#escaped = true;
      this.#hasContent = true;
      if (this.#state === 'start') this.#state = 'plain';
      return;
    }
    if (this.#state === 'quoted') {
      if (character === this.#quote) this.#state = 'closed';
      return;
    }
    if (lineBreak === 'continued') {
      this.#recordLine = this.#line;
      return;
    }
    if (lineBreak === 'new') {
      this.#endRecord();
      return;
    }
    this.#hasContent = true;
    if (character === this.#delimiter) {
      this.#cells += 1;
      this.#state = 'start';
      return;
    }
    this.#readCellCharacter(character);
  }

  #readCellCharacter(character: string): void {
    if (this.#state === 'closed') {
      if (character === this.#quote && this.#doubleQuote) {
        this.#state = 'quoted';
        return;
      }
      throw strictError(`line ${this.#line} has text after a closing quote`, this.#line);
    }
    if (this.#state !== 'start' || (this.#skipInitialSpace && character === ' ')) return;
    if (character === this.#quote) {
      this.#state = 'quoted';
      this.#quoteLine = this.#line;
      return;
    }
    this.#state = 'plain';
  }

  #countLineBreak(character: string): 'new' | 'continued' | undefined {
    const continued = this.#afterCarriageReturn && character === '\n';
    this.#afterCarriageReturn = character === '\r';
    if (continued) return 'continued';
    if (character !== '\n' && character !== '\r') return undefined;
    this.#line += 1;
    return 'new';
  }

  #endRecord(): void {
    const line = this.#recordLine;
    const cells = this.#cells;
    const hasContent = this.#hasContent;
    this.#recordLine = this.#line;
    this.#cells = 1;
    this.#hasContent = false;
    this.#state = 'start';
    if (!hasContent) return;
    this.#width ??= cells;
    if (cells !== this.#width) {
      throw strictError(`line ${line} has ${cells} cells, expected ${this.#width}`, line);
    }
  }
}

const strictError = (message: string, line: number): CsvParseError =>
  new CsvParseError(message, [], { line });

/**
 * Checks a complete document before parsing when strict mode is on.
 *
 * @param {string} source - Text that remains after skipped lines.
 * @param {CsvDialectOptions} options - Quote, escape, and skipped-line rules.
 * @param {string} delimiter - Effective one-character delimiter.
 * @returns {void}
 * @throws {CsvParseError} When the text breaks a structural rule.
 */
export const assertStrictCsv = (
  source: string,
  options: CsvDialectOptions,
  delimiter: string,
): void => {
  if (!options.strict) return;
  const scanner = new StrictCsvScanner(options, delimiter);
  scanner.write(source);
  scanner.end();
};

/**
 * Checks a byte stream while passing every chunk through unchanged.
 *
 * @param {AsyncIterable<Uint8Array>} input - UTF-8 chunks that remain after skipped lines.
 * @param {CsvDialectOptions} options - Quote, escape, and skipped-line rules.
 * @param {string} delimiter - Effective one-character delimiter.
 * @returns {AsyncIterable<Uint8Array>} The same chunks.
 * @throws {CsvParseError} When the text breaks a structural rule.
 */
export async function* strictCsvStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
  delimiter: string,
): AsyncIterable<Uint8Array> {
  const decoder = new StringDecoder('utf8');
  const scanner = new StrictCsvScanner(options, delimiter);
  for await (const chunk of input) {
    scanner.write(decoder.write(Buffer.from(chunk)));
    yield chunk;
  }
  scanner.write(decoder.end());
  scanner.end();
}
