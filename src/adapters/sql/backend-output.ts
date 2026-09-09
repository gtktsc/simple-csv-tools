import type { ExternalSqlCell, ExternalSqlQueryResult } from '@adapters/sql/backend-types';
import { stringifyCsv } from '@services/parsing/csv';

/**
 * Serializes a materialized external query result as header-first CSV.
 *
 * @param {ExternalSqlQueryResult} result - Ordered headers and result rows.
 * @param {string} nullValue - Text substituted for SQL NULL values.
 * @returns {string} Complete CSV document.
 */
export const stringifyExternalSqlRows = (result: ExternalSqlQueryResult, nullValue = ''): string =>
  stringifyCsv([
    result.headers,
    ...result.rows.map((row) => row.map((value) => externalSqlCellText(value, nullValue))),
  ]);

/**
 * Converts a native-driver cell to CSV field text.
 *
 * Dates use second precision, buffers decode as UTF-8, and booleans use Python spelling.
 *
 * @param {ExternalSqlCell} value - Native scalar returned by an external driver.
 * @param {string} nullValue - Text substituted for SQL NULL.
 * @returns {string} CSV-compatible field text.
 */
export const externalSqlCellText = (value: ExternalSqlCell, nullValue = ''): string => {
  if (value === null) return nullValue;
  if (value instanceof Date) {
    return value
      .toISOString()
      .replace('T', ' ')
      .replace(/\.\d{3}Z$/, '');
  }
  if (Buffer.isBuffer(value)) return value.toString('utf8');
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  return String(value);
};
