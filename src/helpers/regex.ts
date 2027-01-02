/**
 * Compile a csvgrep pattern using JavaScript RegExp semantics.
 *
 * @param {string} pattern - User-provided regular-expression source.
 * @param {boolean} ignoreCase - Whether letter case is ignored.
 * @returns {RegExp} Compiled expression preserving JavaScript matching semantics.
 * @throws {Error} When the pattern is not valid JavaScript regular-expression syntax.
 */
export const compileJavaScriptRegex = (pattern: string, ignoreCase = false): RegExp => {
  try {
    return new RegExp(pattern, ignoreCase ? 'i' : '');
  } catch (cause) {
    throw new Error(
      `PatternError: invalid JavaScript regular expression: ${JSON.stringify(pattern)}`,
      { cause },
    );
  }
};
