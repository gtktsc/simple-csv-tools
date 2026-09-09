import { FixedWidthError } from '@adapters/errors';
import {
  assertFixedWidthEncoding,
  FixedWidthRowParser,
  validatedFixedWidthSkipLines,
} from '@adapters/fixed-width-core';
import {
  splitCompleteFixedWidthLines,
  StrictFixedWidthDecoder,
} from '@adapters/fixed-width-decoding';
import { fixedWidthEncodingSupportsStrictStreaming } from '@adapters/fixed-width-encoding';
import type { FixedWidthAsyncOptions } from '@csv-types/convert';

/**
 * Async, bounded-memory fixed-width reader for encoded byte streams.
 * @param {AsyncIterable<Uint8Array>} input - Encoded input chunks.
 * @param {string} schema - Header-first CSV schema text.
 * @param {FixedWidthAsyncOptions} options - Encoding, skipped-line, and null-character behavior.
 * @returns {AsyncIterableIterator<string[]>} Parsed header and data rows.
 */
export async function* fixedWidthRowsAsync(
  input: AsyncIterable<Uint8Array>,
  schema: string,
  options: FixedWidthAsyncOptions = {},
): AsyncIterableIterator<string[]> {
  assertFixedWidthEncoding(options.encoding);
  const encoding = options.encoding ?? 'utf-8';
  if (!fixedWidthEncodingSupportsStrictStreaming(encoding)) {
    throw new FixedWidthError(
      `Strict incremental decoding is not available for encoding: ${encoding}`,
    );
  }
  const skipLines = validatedFixedWidthSkipLines(options.skipLines);
  const lines = decodedFixedWidthLinesAsync(input, encoding)[Symbol.asyncIterator]();
  try {
    for (let skipped = 0; skipped < Math.max(0, skipLines); skipped += 1) {
      if ((await lines.next()).done) break;
    }

    const parser = new FixedWidthRowParser(schema);
    yield parser.headers;
    for (;;) {
      const line = await lines.next();
      if (line.done) return;
      yield parser.parse(
        options.stripNullCharacters ? line.value.replaceAll('\0', '') : line.value,
      );
    }
  } finally {
    await lines.return?.();
  }
}

async function* decodedFixedWidthLinesAsync(
  input: AsyncIterable<Uint8Array>,
  encoding: string,
): AsyncIterableIterator<string> {
  const decoder = new StrictFixedWidthDecoder(encoding);
  let pending = '';

  for await (const chunk of input) {
    if (!(chunk instanceof Uint8Array)) {
      throw new TypeError('fixed-width byte input must contain Uint8Array chunks');
    }
    pending += decoder.write(chunk);
    const complete = splitCompleteFixedWidthLines(pending, false);
    yield* complete.lines;
    pending = complete.pending;
  }

  pending += decoder.end();
  const complete = splitCompleteFixedWidthLines(pending, true);
  yield* complete.lines;
  if (complete.pending.length > 0) yield complete.pending;
}
