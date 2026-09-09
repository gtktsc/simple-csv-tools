/**
 * Reads a CSV cell while treating a short row as an empty field.
 *
 * @param {readonly string[]} row - Source row.
 * @param {number} index - Zero-based column index.
 * @returns {string} Stored field text, or empty text when the cell is absent.
 */
export const valueAt = (row: readonly string[], index: number): string => {
  return row[index] ?? '';
};
