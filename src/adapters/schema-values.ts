import { FixedWidthError } from '@adapters/errors';
import { stringRepr } from '@helpers/value-repr';
import { normalizeIntegerText } from '@services/inference/number-format';

/**
 * Resolves a required fixed-width schema column by exact header name.
 *
 * @param {readonly string[]} header - Schema header row.
 * @param {string} name - Literal identifier expected in the header row.
 * @returns {number} Zero-based column position.
 * @throws {FixedWidthError} When the schema omits the column.
 */
export const requiredSchemaColumn = (header: readonly string[], name: string): number => {
  const index = header.indexOf(name);
  if (index === -1) {
    throw new FixedWidthError(`A column named "${name}" must exist in the schema file.`);
  }
  return index;
};

/**
 * Reads a schema cell without silently accepting a short row.
 *
 * @param {readonly string[]} row - Schema record.
 * @param {number} index - Required zero-based column position.
 * @returns {string} Stored schema value, including empty text.
 * @throws {FixedWidthError} When the row has no value at the position.
 */
export const requiredSchemaValue = (row: readonly string[], index: number): string => {
  if (!(index in row)) {
    throw new FixedWidthError('list index out of range');
  }
  return row[index];
};

/**
 * Parses Python-compatible integer text for fixed-width positions and lengths.
 *
 * @param {string} value - Schema value to parse.
 * @returns {number} Parsed integer value.
 * @throws {FixedWidthError} When the complete value is not an integer token.
 */
export const parseSchemaInteger = (value: string): number => {
  const normalized = normalizeIntegerText(value);
  if (normalized === undefined) {
    throw new FixedWidthError(`invalid literal for int() with base 10: ${stringRepr(value)}`);
  }
  return Number(normalized);
};

/**
 * Extracts a stable message from an arbitrary caught value.
 *
 * @param {unknown} error - Caught exception or rejection reason.
 * @returns {string} Error message or string coercion for non-Error values.
 */
export const errorMessage = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error);
};
