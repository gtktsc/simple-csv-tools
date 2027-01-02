import type { CsvChunks } from '@csv-types/public-csv';

/**
 * Encodes text chunks as UTF-8 and passes byte chunks through.
 *
 * A surrogate pair split between two text chunks is joined before encoding.
 *
 * @param {CsvChunks} input - Byte or text chunks in order.
 * @returns {AsyncIterable<Uint8Array>} UTF-8 chunks.
 */
export async function* csvByteChunks(input: CsvChunks): AsyncIterable<Uint8Array> {
  let pending = '';
  for await (const chunk of input) {
    if (typeof chunk !== 'string') {
      yield chunk;
      continue;
    }
    const text = pending + chunk;
    const splitPair = /[\uD800-\uDBFF]$/.test(text);
    pending = splitPair ? text.slice(-1) : '';
    yield Buffer.from(splitPair ? text.slice(0, -1) : text);
  }
  if (pending) yield Buffer.from(pending);
}
