import {
  assertFixedWidthEncoding,
  FixedWidthReader,
  validatedFixedWidthSkipLines,
} from '@adapters/fixed-width-core';
import { fixedWidthLines } from '@adapters/fixed-width-decoding';
import type { FixedWidthInput, FixedWidthOptions } from '@csv-types/convert';

/**
 * Applies line skipping and schema parsing as a one-pass fixed-width row iterator.
 *
 * @param {FixedWidthInput} input - Complete text or homogeneous iterable chunks.
 * @param {string} schema - Header-first CSV field schema.
 * @param {FixedWidthOptions} options - Encoding and leading-line policy.
 * @returns {IterableIterator<string[]>} Header row followed by parsed records.
 */
export function* iterateFixedWidthRows(
  input: FixedWidthInput,
  schema: string,
  options: FixedWidthOptions,
): IterableIterator<string[]> {
  assertFixedWidthEncoding(options.encoding);
  const skipLines = validatedFixedWidthSkipLines(options.skipLines);

  const lines = fixedWidthLines(input, options.encoding);
  for (let skipped = 0; skipped < Math.max(0, skipLines); skipped += 1) {
    if (lines.next().done) break;
  }
  yield* new FixedWidthReader(lines, schema);
}
