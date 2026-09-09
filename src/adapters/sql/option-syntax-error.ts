/**
 * Throws a Python-shaped syntax error for SQL option literal diagnostics.
 *
 * @param {string} message - Syntax detail without the exception prefix.
 * @param {number} line - One-based source line, or zero for empty input compatibility.
 * @returns {never} This function never returns.
 * @throws {SyntaxError} Always, with the source line and syntax detail.
 */
export const throwSyntaxError = (message = 'invalid syntax', line = 1): never => {
  throw new SyntaxError(`SyntaxError: ${message} (<unknown>, line ${line})`);
};
