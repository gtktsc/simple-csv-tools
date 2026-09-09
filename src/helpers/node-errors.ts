/**
 * Narrow an unknown failure to a Node error carrying a filesystem-style code.
 *
 * @param {unknown} error - Caught value to inspect.
 * @returns {boolean} Whether code-based Node error handling is safe.
 */
export const isNodeError = (error: unknown): error is NodeJS.ErrnoException => {
  return error instanceof Error && 'code' in error;
};
