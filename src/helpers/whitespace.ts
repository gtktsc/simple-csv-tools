/** Unicode whitespace class plus ASCII file, group, record, and unit separators. */
export const WHITESPACE_CLASS = String.raw`[\p{White_Space}\u001C-\u001F]`;

const EDGE_WHITESPACE = new RegExp(`^${WHITESPACE_CLASS}+|${WHITESPACE_CLASS}+$`, 'gu');
const WHITESPACE_RUN = new RegExp(`${WHITESPACE_CLASS}+`, 'gu');
const ONLY_WHITESPACE = new RegExp(`^${WHITESPACE_CLASS}*$`, 'u');

/**
 * Remove recognized whitespace only from both edges of text.
 *
 * @param {string} value - Text whose edges should be trimmed.
 * @returns {string} Text with internal whitespace preserved.
 */
export const stripWhitespace = (value: string): string => {
  return value.replace(EDGE_WHITESPACE, '');
};

/**
 * Trim text and collapse every internal whitespace run to one ASCII space.
 *
 * @param {string} value - Text to normalize.
 * @returns {string} Normalized text suitable for token parsing.
 */
export const collapseWhitespace = (value: string): string => {
  return stripWhitespace(value).replace(WHITESPACE_RUN, ' ');
};

/**
 * Collapse whitespace runs to single ASCII spaces.
 *
 * @param {string} value - Text to normalize before splitting.
 * @returns {string} Trimmed text containing single-space separators.
 */
export const normalizeSplitWhitespace = (value: string): string => {
  return collapseWhitespace(value);
};

/**
 * Test whether text contains only recognized whitespace characters.
 *
 * @param {string} value - Text to inspect.
 * @returns {boolean} Whether no non-whitespace character is present.
 */
export const isOnlyWhitespace = (value: string): boolean => {
  return ONLY_WHITESPACE.test(value);
};

/**
 * Replace each complete whitespace run without changing surrounding text.
 *
 * @param {string} value - Text containing runs to replace.
 * @param {string} replacement - Literal replacement for each run.
 * @returns {string} Text with all recognized whitespace runs replaced.
 */
export const replaceWhitespace = (value: string, replacement: string): string => {
  return value.replace(WHITESPACE_RUN, replacement);
};
