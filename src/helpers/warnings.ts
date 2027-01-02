/**
 * Formats a diagnostic that does not stop the command.
 *
 * @param {string} message - Plain sentence without a trailing newline.
 * @returns {string} One stderr line with the shared program prefix.
 */
export const toolWarning = (message: string): string => `simple-csv-tools: warning: ${message}\n`;

/**
 * Reports a column that had no name in the input.
 *
 * @param {number} position - One-based column position.
 * @param {string} name - Generated name used in the output.
 * @returns {string} One stderr line.
 */
export const unnamedColumnWarning = (position: number, name: string): string =>
  toolWarning(`column ${position} has no name; it is called "${name}" in the output.`);

/**
 * Reports a repeated column name.
 *
 * @param {string} name - Name already used by an earlier column.
 * @param {string} renamed - Unique name used in the output.
 * @returns {string} One stderr line.
 */
export const duplicateColumnWarning = (name: string, renamed: string): string =>
  toolWarning(`column name "${name}" is repeated; the later one is renamed to "${renamed}".`);
