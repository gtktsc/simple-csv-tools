import { StringDecoder } from 'node:string_decoder';

import {
  type CsvDialectOptions,
  csvSniffSampleReady,
  resolveDelimiter,
  validateCsvReadDialect,
} from '@services/parsing/csv';

/**
 * Resolves a stream delimiter from a bounded prefix and replays all bytes.
 * Explicit delimiters skip buffering; failures close the source iterator.
 *
 * @param {AsyncIterable<Uint8Array>} input - UTF-8 CSV byte chunks.
 * @param {CsvDialectOptions} options - Dialect and sniff-limit settings.
 * @returns {Promise<{ input: AsyncIterable<Uint8Array>; options: CsvDialectOptions }>} Replayable input and resolved options.
 */
export const prepareCsvReadStream = async (
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
) => {
  validateCsvReadDialect(options);
  const sniffLimit = options.snifflimit ?? options.sniffLimit;
  if (options.tabs || options.delimiter || sniffLimit === undefined || sniffLimit === 0) {
    return { input, options };
  }
  const iterator = input[Symbol.asyncIterator]();
  const chunks: Uint8Array[] = [];
  const decoder = new StringDecoder('utf8');
  let sample = '';
  try {
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        sample += decoder.end();
        break;
      }
      chunks.push(next.value);
      sample += decoder.write(Buffer.from(next.value));
      if (csvSniffSampleReady(sample, options)) break;
    }
    const preparedOptions = { ...options, delimiter: resolveDelimiter(options, sample) };
    validateCsvReadDialect(preparedOptions);
    return { input: replayInput(chunks, iterator), options: preparedOptions };
  } catch (error) {
    await iterator.return?.().catch(() => undefined);
    throw error;
  }
};

async function* replayInput(
  chunks: readonly Uint8Array[],
  iterator: AsyncIterator<Uint8Array>,
): AsyncIterable<Uint8Array> {
  let completed = false;
  try {
    yield* chunks;
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        completed = true;
        return;
      }
      yield next.value;
    }
  } finally {
    if (!completed) await iterator.return?.().catch(() => undefined);
  }
}
