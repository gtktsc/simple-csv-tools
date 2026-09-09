import { FixedWidthError } from '@adapters/errors';
import { fixedWidthLines } from '@adapters/fixed-width-decoding';
import { fixedWidthEncodingExists } from '@adapters/fixed-width-encoding';
import {
  errorMessage,
  parseSchemaInteger,
  requiredSchemaColumn,
  requiredSchemaValue,
} from '@adapters/schema-values';
import type { FixedWidthField, FixedWidthInput } from '@csv-types/convert';
import { stripWhitespace } from '@helpers/whitespace';
import { parseCsv } from '@services/parsing/csv';

/** Decode fixed-width field definitions from schema rows. */
export class SchemaDecoder {
  readonly column: number;
  readonly start: number;
  readonly length: number;
  private inferredOneBased: boolean | undefined;

  /**
   * Resolve required schema columns.
   * @param {readonly string[]} header - Schema CSV header names.
   */
  constructor(header: readonly string[]) {
    this.column = requiredSchemaColumn(header, 'column');
    this.start = requiredSchemaColumn(header, 'start');
    this.length = requiredSchemaColumn(header, 'length');
  }

  /**
   * Report the offset convention inferred from decoded records.
   * @returns {boolean | undefined} Whether decoded offsets use one-based positions.
   */
  get oneBased(): boolean | undefined {
    return this.inferredOneBased;
  }

  /**
   * Decode one schema record.
   * @param {readonly string[]} row - Schema values aligned with the resolved columns.
   * @returns {FixedWidthField} Normalized field definition.
   */
  decode(row: readonly string[]): FixedWidthField {
    const startValue = requiredSchemaValue(row, this.start);
    this.inferredOneBased ??= parseSchemaInteger(startValue) === 1;

    return {
      name: requiredSchemaValue(row, this.column),
      start: parseSchemaInteger(startValue) - (this.inferredOneBased ? 1 : 0),
      length: parseSchemaInteger(requiredSchemaValue(row, this.length)),
    };
  }
}

/** Parse text records using a CSV-formatted fixed-width schema. */
export class FixedWidthRowParser {
  readonly fields: readonly FixedWidthField[];

  /**
   * Parse and validate a fixed-width schema.
   * @param {string} schema - Header-first CSV schema text.
   */
  constructor(schema: string) {
    const table = parseCsv(schema);
    const headers = schema.startsWith('\uFEFF')
      ? table.headers.map((header, index) => (index === 0 ? `\uFEFF${header}` : header))
      : table.headers;
    const decoder = new SchemaDecoder(headers);
    this.fields = table.rows.map((row, index) => {
      try {
        return decoder.decode(row);
      } catch (error) {
        throw new FixedWidthError(
          `Error reading schema at line ${index + 2}: ${errorMessage(error)}`,
          { cause: error },
        );
      }
    });
  }

  /**
   * List output field names in schema order.
   * @returns {string[]} Output headers in schema field order.
   */
  get headers(): string[] {
    return this.fields.map((field) => field.name);
  }

  /**
   * Parse one fixed-width text line.
   * @param {string} line - Input record without its line terminator.
   * @returns {string[]} Trimmed field values.
   */
  parse(line: string): string[] {
    const characters = Array.from(line);
    return this.fields.map((field) =>
      stripWhitespace(characters.slice(field.start, field.start + field.length).join('')),
    );
  }

  /**
   * Parse one line into a header-keyed record.
   * @param {string} line - Input record without its line terminator.
   * @returns {Record<string, string>} Field values keyed by schema header.
   */
  parseDict(line: string): Record<string, string> {
    const values = this.parse(line);
    return Object.fromEntries(this.headers.map((header, index) => [header, values[index]]));
  }
}

/** Lazy, header-first fixed-width row reader. */
export class FixedWidthReader implements IterableIterator<string[]> {
  public header = true;
  public readonly parser: FixedWidthRowParser;
  readonly #lines: Iterator<string>;

  /**
   * Create a one-shot fixed-width row iterator.
   * @param {FixedWidthInput} input - Complete text, lines, or encoded chunks.
   * @param {string} schema - Header-first CSV schema text.
   * @param {string} [encoding] - Character encoding used for byte chunks.
   */
  public constructor(input: FixedWidthInput, schema: string, encoding?: string) {
    assertFixedWidthEncoding(encoding);
    assertRestartableFixedWidthInputMode(input);
    this.#lines = fixedWidthLines(input, encoding);
    this.parser = new FixedWidthRowParser(schema);
  }

  /**
   * Return this reader as its own iterator.
   * @returns {this} This one-shot iterator.
   */
  public [Symbol.iterator](): this {
    return this;
  }

  /**
   * Read the next header or fixed-width data row.
   * @returns {IteratorResult<string[]>} Next header or parsed data row.
   */
  public next(): IteratorResult<string[]> {
    if (this.header) {
      this.header = false;
      return { done: false, value: this.parser.headers };
    }

    const line = this.#lines.next();
    if (line.done) return { done: true, value: undefined };
    return { done: false, value: this.parser.parse(line.value) };
  }
}

/**
 * Validates that a requested fixed-width byte encoding is recognized.
 *
 * @param {string | undefined} encoding - Optional encoding name from conversion options.
 * @returns {void}
 * @throws {FixedWidthError} When iconv cannot resolve the encoding.
 */
export const assertFixedWidthEncoding = (encoding: string | undefined): void => {
  if (encoding !== undefined && !fixedWidthEncodingExists(encoding)) {
    throw new FixedWidthError(`LookupError: unknown encoding: ${encoding}`);
  }
};

/**
 * Normalizes and validates the number of leading fixed-width lines to skip.
 *
 * Negative integers remain valid and behave as zero during iteration.
 *
 * @param {number | undefined} value - Optional skip-lines argument.
 * @returns {number} Supplied integer or the zero default.
 * @throws {FixedWidthError} When the argument is not an integer.
 */
export const validatedFixedWidthSkipLines = (value: number | undefined): number => {
  const skipLines = value ?? 0;
  if (!Number.isInteger(skipLines)) {
    throw new FixedWidthError('skip_lines argument must be an int');
  }
  return skipLines;
};

/**
 * Rejects restartable fixed-width iterables containing mixed text and byte chunks.
 *
 * One-shot iterators are validated lazily during consumption to avoid exhausting them.
 *
 * @param {FixedWidthInput} input - Complete text or iterable input source.
 * @returns {void}
 * @throws {TypeError} When a restartable iterable mixes source modes.
 */
export const assertRestartableFixedWidthInputMode = (input: FixedWidthInput): void => {
  if (typeof input === 'string') return;
  const iterator = input[Symbol.iterator]();
  if ((iterator as unknown) === input) return;

  let mode: 'bytes' | 'text' | undefined;
  for (const chunk of input as Iterable<string | Uint8Array>) {
    const chunkMode =
      typeof chunk === 'string' ? 'text' : chunk instanceof Uint8Array ? 'bytes' : undefined;
    if (chunkMode === undefined || (mode !== undefined && chunkMode !== mode)) {
      throw new TypeError('fixed-width input must not mix text lines and byte chunks');
    }
    mode = chunkMode;
  }
};
