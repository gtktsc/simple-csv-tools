import iconv from 'iconv-lite';

import { FixedWidthDecodeError, FixedWidthError } from '@adapters/errors';
import {
  fixedWidthEncodingSupportsStrictStreaming,
  normalizedEncodingKey,
  normalizedFixedWidthEncoding,
  strictTextDecoder,
} from '@adapters/fixed-width-encoding';
import type { FixedWidthInput } from '@csv-types/convert';

import type { TextDecoder } from 'node:util';

/**
 * Iterates logical fixed-width lines from text, text chunks, or encoded byte chunks.
 *
 * Byte input is decoded strictly across chunk boundaries; line terminators are omitted.
 *
 * @param {FixedWidthInput} input - Complete text or homogeneous iterable chunks.
 * @param {string} encoding - Character encoding used for byte chunks.
 * @returns {IterableIterator<string>} One decoded record line at a time.
 * @throws {TypeError | FixedWidthDecodeError} When modes mix or bytes are invalid.
 */
export function* fixedWidthLines(
  input: FixedWidthInput,
  encoding = 'utf-8',
): IterableIterator<string> {
  if (typeof input === 'string') {
    yield* fixedWidthTextLines(input);
    return;
  }

  const iterator: Iterator<string | Uint8Array> = input[Symbol.iterator]();
  const first = iterator.next();
  if (first.done) return;
  if (typeof first.value === 'string') {
    yield first.value;
    for (let next = iterator.next(); !next.done; next = iterator.next()) {
      if (typeof next.value !== 'string') {
        throw new TypeError('fixed-width input must not mix text lines and byte chunks');
      }
      yield next.value;
    }
    return;
  }
  yield* decodedFixedWidthLines(first.value, iterator, encoding);
}

function* fixedWidthTextLines(input: string): IterableIterator<string> {
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '\r' || character === '\n') {
      yield input.slice(start, index);
      if (character === '\r' && input[index + 1] === '\n') {
        index += 1;
      }
      start = index + 1;
    }
  }
  if (start < input.length) {
    yield input.slice(start);
  }
}

function* decodedFixedWidthLines(
  first: Uint8Array,
  iterator: Iterator<string | Uint8Array>,
  encoding: string,
): IterableIterator<string> {
  const decoder = new StrictFixedWidthDecoder(encoding);
  let pending = '';
  let chunk: string | Uint8Array = first;

  for (;;) {
    if (!(chunk instanceof Uint8Array)) {
      throw new TypeError('fixed-width input must not mix text lines and byte chunks');
    }
    pending += decoder.write(chunk);
    pending = yield* completeFixedWidthLines(pending, false);
    const next = iterator.next();
    if (next.done) break;
    chunk = next.value;
  }

  pending += decoder.end();
  pending = yield* completeFixedWidthLines(pending, true);
  if (pending.length > 0) yield pending;
}

function* completeFixedWidthLines(text: string, final: boolean): Generator<string, string> {
  const complete = splitCompleteFixedWidthLines(text, final);
  yield* complete.lines;
  return complete.pending;
}

/**
 * Separates terminated lines from a suffix that needs more input.
 *
 * @param {string} text - Decoded text accumulated across chunks.
 * @param {boolean} final - Whether no later chunk can complete a trailing CR.
 * @returns {{ lines: string[]; pending: string }} Complete lines and unconsumed suffix.
 */
export const splitCompleteFixedWidthLines = (
  text: string,
  final: boolean,
): { lines: string[]; pending: string } => {
  const lines: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character !== '\r' && character !== '\n') continue;
    if (character === '\r' && index + 1 === text.length && !final) break;

    lines.push(text.slice(start, index));
    if (character === '\r' && text[index + 1] === '\n') index += 1;
    start = index + 1;
  }
  return { lines, pending: text.slice(start) };
};

/**
 * Incrementally decodes fixed-width bytes with fatal validation and BOM handling.
 */
export class StrictFixedWidthDecoder {
  readonly #decoder: ReturnType<typeof iconv.getDecoder>;
  readonly #encoding: string;
  readonly #stripInitialBom: boolean;
  readonly #validator: TextDecoder | undefined;
  #atStart = true;

  /**
   * Creates a stateful strict decoder for one byte stream.
   *
   * @param {string} encoding - Encoding supported by strict streaming validation.
   * @throws {FixedWidthError} When strict incremental validation is unavailable.
   */
  constructor(encoding: string) {
    this.#encoding = encoding;
    const normalized = normalizedFixedWidthEncoding(encoding);
    if (!fixedWidthEncodingSupportsStrictStreaming(encoding)) {
      throw new FixedWidthError(
        `Strict incremental decoding is not available for encoding: ${encoding}`,
      );
    }
    this.#decoder = iconv.getDecoder(normalized, { stripBOM: false });
    this.#stripInitialBom = normalizedEncodingKey(encoding) === 'utf8sig';
    this.#validator = strictTextDecoder(normalized);
  }

  /**
   * Decodes a non-final byte chunk while retaining incomplete sequences.
   *
   * @param {Uint8Array} chunk - Next bytes from the input stream.
   * @returns {string} Complete decoded text produced by this chunk.
   * @throws {FixedWidthDecodeError} When bytes violate the selected encoding.
   */
  write(chunk: Uint8Array): string {
    try {
      this.#validator?.decode(chunk, { stream: true });
    } catch (error) {
      throw new FixedWidthDecodeError(this.#encoding, { cause: error });
    }
    return this.#stripBom(
      this.#decoder.write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)),
    );
  }

  /**
   * Finalizes decoding and rejects any incomplete terminal byte sequence.
   *
   * @returns {string} Remaining decoded text after decoder flush.
   * @throws {FixedWidthDecodeError} When the stream ends with invalid bytes.
   */
  end(): string {
    try {
      this.#validator?.decode();
    } catch (error) {
      throw new FixedWidthDecodeError(this.#encoding, { cause: error });
    }
    return this.#stripBom(this.#decoder.end() ?? '');
  }

  #stripBom(value: string): string {
    if (!this.#atStart || value.length === 0) return value;
    this.#atStart = false;
    return this.#stripInitialBom && value.charCodeAt(0) === 0xfeff ? value.slice(1) : value;
  }
}
