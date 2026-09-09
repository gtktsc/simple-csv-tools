/**
 * Compile a csvgrep pattern using JavaScript RegExp semantics without flags.
 *
 * @param {string} pattern - User-provided regular-expression source.
 * @returns {RegExp} Compiled expression preserving JavaScript matching semantics.
 * @throws {Error} When the pattern is not valid JavaScript regular-expression syntax.
 */
export const compileJavaScriptRegex = (pattern: string): RegExp => {
  try {
    return new RegExp(pattern);
  } catch (cause) {
    throw new Error(
      `PatternError: invalid JavaScript regular expression: ${JSON.stringify(pattern)}`,
      { cause },
    );
  }
};
