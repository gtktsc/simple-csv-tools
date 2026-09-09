import { assertRestartableFixedWidthInputMode } from '@adapters/fixed-width-core';
import { iterateFixedWidthRows } from '@adapters/fixed-width-stream';
import type { FixedToCsvOptions, FixedWidthInput, FixedWidthOptions } from '@csv-types/convert';
import { stringifyCsv } from '@services/parsing/csv';

/**
 * Parse fixed-width input into header-first rows.
 * @param {FixedWidthInput} input - Complete text, lines, or encoded chunks.
 * @param {string} schema - Header-first CSV schema text.
 * @param {FixedWidthOptions} options - Skipped-line and encoding behavior.
 * @returns {string[][]} Parsed header and data rows.
 */
export const fixedWidthRows = (
  input: FixedWidthInput,
  schema: string,
  options: FixedWidthOptions = {},
): string[][] => {
  assertRestartableFixedWidthInputMode(input);
  return [...iterateFixedWidthRows(input, schema, options)];
};

/**
 * Convert fixed-width input into CSV text or writer chunks.
 * @param {FixedWidthInput} input - Complete text, lines, or encoded chunks.
 * @param {string} schema - Header-first CSV schema text.
 * @param {FixedToCsvOptions} options - Parsing and optional writer behavior.
 * @returns {string} Complete CSV text, or an empty string when writing chunks.
 */
export const fixedToCsv = (
  input: FixedWidthInput,
  schema: string,
  options: FixedToCsvOptions = {},
): string => {
  assertRestartableFixedWidthInputMode(input);
  const rows = iterateFixedWidthRows(input, schema, options);
  if (options.write) {
    const chunks = [...rows].map((row) => stringifyCsv([row]));
    for (const chunk of chunks) options.write(chunk);
    return '';
  }
  return stringifyCsv([...rows]);
};
