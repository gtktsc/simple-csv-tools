import { type ExternalSqlCell, externalSqlCellText } from '@adapters/sql/backends';
import type { SqlCell, SqlNullCell } from '@csv-types/sql2csv';
import { stringifyCsv } from '@services/parsing/csv';

/** Explicit sentinel distinguishing SQL null from an empty string. */
export const SQL_NULL_CELL: SqlNullCell = { __sqlNullCell: true };

/**
 * Converts an external driver value to the shared SQL cell representation.
 *
 * @param {ExternalSqlCell} value - Driver result value.
 * @returns {SqlCell} Serializable cell or SQL-null sentinel.
 */
export const externalSqlCellToSqlCell = (value: ExternalSqlCell): SqlCell => {
  if (value === null) {
    return SQL_NULL_CELL;
  }
  if (Buffer.isBuffer(value)) {
    return bytesLiteral(value);
  }
  return externalSqlCellText(value);
};

/**
 * Formats binary data as a printable Python bytes literal.
 *
 * @param {Uint8Array} value - Raw bytes.
 * @returns {string} Escaped bytes-literal text.
 */
export const bytesLiteral = (value: Uint8Array): string => {
  const quote = value.includes(0x27) && !value.includes(0x22) ? '"' : "'";
  const body = [...value]
    .map((byte) => {
      if (byte === 0x5c) return '\\\\';
      if (byte === quote.charCodeAt(0)) return `\\${quote}`;
      if (byte === 0x0a) return '\\n';
      if (byte === 0x0d) return '\\r';
      if (byte === 0x09) return '\\t';
      return byte >= 0x20 && byte <= 0x7e
        ? String.fromCharCode(byte)
        : `\\x${byte.toString(16).padStart(2, '0')}`;
    })
    .join('');
  return `b${quote}${body}${quote}`;
};

/**
 * Converts a SQL cell to text for fallback expression evaluation.
 *
 * @param {SqlCell} value - Cell or SQL-null sentinel.
 * @returns {string} Cell text, with null represented as an empty string.
 */
export const stringifySqlCellForExpression = (value: SqlCell): string => {
  return typeof value === 'object' ? '' : value;
};

/**
 * Serializes SQL result cells as RFC-compatible CSV rows.
 *
 * @param {readonly (readonly SqlCell[])[]} rows - Header and data rows.
 * @returns {string} Complete CSV output.
 */
export const stringifySql2csvRows = (rows: readonly (readonly SqlCell[])[]): string => {
  return stringifyCsv(
    rows.map((row) => row.map((value) => (typeof value === 'object' ? null : value))),
  );
};

/**
 * Adds the optional line-number column to an entire result set.
 *
 * @param {readonly (readonly SqlCell[])[]} rows - Header and data rows.
 * @param {boolean | undefined} enabled - Whether numbering is requested.
 * @returns {SqlCell[][]} Copied rows with consistent numbering.
 */
export const withSql2csvLineNumbers = (
  rows: readonly (readonly SqlCell[])[],
  enabled: boolean | undefined,
): SqlCell[][] => {
  return rows.map((row, index) => withSql2csvLineNumber(row, enabled, index));
};

/**
 * Adds the correct header or data line number to one output row.
 *
 * @param {readonly SqlCell[]} row - Result row.
 * @param {boolean | undefined} enabled - Whether numbering is requested.
 * @param {number} outputIndex - Zero-based output row index including headers.
 * @returns {SqlCell[]} Copied row with optional leading number.
 */
export const withSql2csvLineNumber = (
  row: readonly SqlCell[],
  enabled: boolean | undefined,
  outputIndex: number,
): SqlCell[] => {
  return enabled ? [outputIndex === 0 ? 'line_number' : String(outputIndex), ...row] : [...row];
};
