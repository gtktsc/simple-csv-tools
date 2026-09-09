/**
 * Render text using deterministic Python-like quoting for diagnostics and tables.
 *
 * @param {string} value - Text to quote and escape.
 * @returns {string} Single- or double-quoted representation with control characters escaped.
 */
export const stringRepr = (value: string): string => {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'";
  const simpleEscapes = new Map([
    ['\\', '\\\\'],
    ['\t', '\\t'],
    ['\n', '\\n'],
    ['\r', '\\r'],
    [quote, `\\${quote}`],
  ]);
  const escaped = Array.from(value, (character) => {
    const simpleEscape = simpleEscapes.get(character);
    if (simpleEscape !== undefined) return simpleEscape;
    if (character === ' ' || !/[\p{C}\p{Z}]/u.test(character)) return character;
    const codePoint = character.codePointAt(0) as number;
    if (codePoint <= 0xff) return `\\x${codePoint.toString(16).padStart(2, '0')}`;
    if (codePoint <= 0xffff) return `\\u${codePoint.toString(16).padStart(4, '0')}`;
    return `\\U${codePoint.toString(16).padStart(8, '0')}`;
  }).join('');
  return `${quote}${escaped}${quote}`;
};
