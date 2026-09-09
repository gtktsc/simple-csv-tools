/**
 * Create deterministic spreadsheet-style fallback headers for a headerless table.
 *
 * @param {number} count - Number of headers to create.
 * @returns {string[]} Lowercase column labels in source order.
 */
export const makeDefaultHeaders = (count: number): string[] => {
  return Array.from({ length: count }, (_, index) => columnName(index));
};

const columnName = (index: number): string => {
  const letter = String.fromCharCode(97 + (index % 26));
  return letter.repeat(Math.floor(index / 26) + 1);
};
