import type { GuessableInputFormat } from '@csv-types/convert';

/**
 * Infers the input format from a filename extension.
 * @param {string} filename - Input filename or path.
 * @returns {GuessableInputFormat | undefined} Recognized format, fixed-width fallback, or undefined.
 */
export const guessFormat = (filename: string): GuessableInputFormat | undefined => {
  const lastPeriod = filename.lastIndexOf('.');
  if (lastPeriod === -1) {
    return 'fixed';
  }

  const extension = filename.slice(lastPeriod + 1).toLowerCase();
  if (extension === 'json' || extension === 'js') {
    return 'json';
  }
  if (
    extension === 'csv' ||
    extension === 'dbf' ||
    extension === 'fixed' ||
    extension === 'ods' ||
    extension === 'xls' ||
    extension === 'xlsx'
  ) {
    return extension;
  }
  return undefined;
};
