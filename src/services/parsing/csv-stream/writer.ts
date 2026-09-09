import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { stringify, type Options as StringifyOptions } from 'csv-stringify';

import { normalizeCsvWriterValue } from '@services/parsing/csv';

/**
 * Serializes records to UTF-8 CSV chunks with bounded memory.
 *
 * The iterator owns and closes its stringifier pipeline when iteration
 * completes or the consumer stops early.
 *
 * @param {AsyncIterable<readonly unknown[]>} records - Records to serialize in order.
 * @param {StringifyOptions} options - csv-stringify dialect and output settings.
 * @returns {AsyncIterable<Uint8Array>} Serialized byte chunks.
 */
export async function* stringifyCsvRecordStream(
  records: AsyncIterable<readonly unknown[]>,
  options: StringifyOptions = {},
): AsyncIterable<Uint8Array> {
  const stringifier = stringify(options);
  const completion = pipeline(Readable.from(normalizeRecords(records)), stringifier);
  let completed = false;
  try {
    for await (const chunk of stringifier) {
      yield Buffer.from(chunk);
    }
    completed = true;
    await completion;
  } catch (error) {
    await completion.catch(() => undefined);
    throw error;
  } finally {
    if (!completed) {
      stringifier.destroy();
      await completion.catch(() => undefined);
    }
  }
}

async function* normalizeRecords(
  records: AsyncIterable<readonly unknown[]>,
): AsyncIterable<unknown[]> {
  for await (const record of records) yield record.map(normalizeCsvWriterValue);
}
