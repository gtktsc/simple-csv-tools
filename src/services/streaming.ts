const STREAM_SAFE_ENCODINGS = new Set(['utf-8', 'utf8', 'utf-8-sig']);

/**
 * Test whether input decoding can operate incrementally without split-character corruption.
 *
 * @param {string | undefined} encoding - Requested input encoding.
 * @returns {boolean} Whether UTF-8 streaming path may be used safely.
 */
export const streamSafeEncoding = (encoding: string | undefined): boolean => {
  return encoding === undefined || STREAM_SAFE_ENCODINGS.has(encoding.toLowerCase());
};
