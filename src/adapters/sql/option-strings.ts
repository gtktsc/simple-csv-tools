import { throwSyntaxError } from '@adapters/sql/option-syntax-error';

type StringToken = {
  content: string;
  end: number;
  prefix: string;
};

type StringSequence = {
  supported: boolean;
  value: string;
};

/**
 * Parses adjacent Python string tokens and reports whether their prefixes are supported.
 *
 * Raw and Unicode strings are decoded; valid bytes/formatted expressions are
 * recognized but flagged for source preservation by the caller.
 *
 * @param {string} value - Complete candidate expression.
 * @param {boolean} allowLineSeparated - Whether implicit concatenation may cross lines.
 * @returns {StringSequence | undefined} Parsed sequence, or undefined when source is not all strings.
 * @throws {SyntaxError} When quoting, prefixes, or formatted fields are malformed.
 */
export const parseStringSequence = (
  value: string,
  allowLineSeparated = false,
): StringSequence | undefined => {
  let cursor = 0;
  let parsed = '';
  let supported = true;
  let found = false;
  while (cursor < value.length) {
    const token = readStringToken(value, cursor);
    if (!token) return undefined;
    found = true;
    const prefix = token.prefix.toLowerCase();
    if (prefix.includes('f')) validateFormattedString(token);
    const tokenSupported = prefix === '' || prefix === 'r' || prefix === 'u';
    supported &&= tokenSupported;
    if (tokenSupported) parsed += decodeStringToken(token);
    const separator = consumeStringSeparators(value, token.end);
    cursor = separator.cursor;
    if (value[cursor] === '#' && !/[\r\n]/.test(value.slice(cursor))) cursor = value.length;
    if (disallowedLineSeparatedString(value, cursor, separator.lineSeparated, allowLineSeparated)) {
      throwSyntaxError('invalid syntax', 2);
    }
  }
  return found ? { supported, value: parsed } : undefined;
};

const disallowedLineSeparatedString = (
  value: string,
  cursor: number,
  lineSeparated: boolean,
  allowLineSeparated: boolean,
): boolean =>
  lineSeparated &&
  !allowLineSeparated &&
  cursor < value.length &&
  readStringToken(value, cursor) !== undefined;

const consumeStringSeparators = (
  value: string,
  start: number,
): { cursor: number; lineSeparated: boolean } => {
  let cursor = start;
  let lineSeparated = false;
  while (cursor < value.length) {
    if (/\s/.test(value[cursor])) {
      lineSeparated ||= value[cursor] === '\n' || value[cursor] === '\r';
      cursor += 1;
      continue;
    }
    const escapedLine =
      value[cursor] === '\\' &&
      (value[cursor + 1] === '\n' || (value[cursor + 1] === '\r' && value[cursor + 2] === '\n'));
    if (!escapedLine) break;
    cursor += value[cursor + 1] === '\r' ? 3 : 2;
  }
  return { cursor, lineSeparated };
};

/**
 * Rejects incompatible Python string-prefix combinations before token parsing.
 *
 * @param {string} value - Candidate expression beginning at its first token.
 * @returns {void}
 * @throws {SyntaxError} When Unicode/raw or bytes/formatted prefixes conflict.
 */
export const validateStringPrefix = (value: string): void => {
  if (/^(?:[uU][rR]|[rR][uU])(?="""|'''|"|')/.test(value)) {
    throwSyntaxError("'u' and 'r' prefixes are incompatible");
  }
  if (/^(?:uu|rr)(?="""|'''|"|')/i.test(value)) throwSyntaxError();
  if (/^(?:bf|fb)(?="""|'''|"|')/i.test(value)) {
    throwSyntaxError("'b' and 'f' prefixes are incompatible");
  }
};

const validateFormattedString = (token: StringToken): void => {
  const fields = token.content
    .replaceAll('{{', '')
    .replaceAll('}}', '')
    .matchAll(/\{([^{}]*)\}/g);
  for (const field of fields) {
    const expression = field[1].split(/[!:]/, 1)[0].trim();
    if (/[+\-*/%@&|^~<>=:]$/.test(expression)) {
      throwSyntaxError("f-string: expecting '=', or '!', or ':', or '}'");
    }
  }
};

/**
 * Reads one Python quoted-string token from a source offset.
 *
 * @param {string} value - Complete expression source.
 * @param {number} start - Zero-based token offset.
 * @returns {StringToken | undefined} Token content, prefix, and ending offset, or no match.
 * @throws {SyntaxError} When a recognized token is unterminated.
 */
export const readStringToken = (value: string, start: number): StringToken | undefined => {
  const match = /^((?:[rR][fFbB]|[fFbB][rR]|[rRuUbBfF])?)("""|'''|"|')/.exec(value.slice(start));
  if (!match) return undefined;
  const prefix = match[1];
  if (prefix !== '' && start > 0 && /\w/.test(value[start - 1])) return undefined;
  const quote = match[2];
  const contentStart = start + prefix.length + quote.length;
  let cursor = contentStart;
  while (cursor < value.length) {
    if (value.startsWith(quote, cursor)) {
      return {
        content: value.slice(contentStart, cursor),
        end: cursor + quote.length,
        prefix,
      };
    }
    const char = value[cursor];
    if (quote.length === 1 && (char === '\n' || char === '\r')) {
      throwSyntaxError('unterminated string literal (detected at line 1)');
    }
    cursor +=
      char === '\\' ? (value[cursor + 1] === '\r' && value[cursor + 2] === '\n' ? 3 : 2) : 1;
  }
  throwSyntaxError(
    quote.length === 3
      ? 'unterminated triple-quoted string literal (detected at line 1)'
      : 'unterminated string literal (detected at line 1)',
  );
};

const decodeStringToken = (token: StringToken): string => {
  if (token.prefix.toLowerCase() === 'r') return token.content;
  let decoded = '';
  for (let index = 0; index < token.content.length; ) {
    const char = token.content[index];
    if (char !== '\\') {
      decoded += char;
      index += 1;
      continue;
    }
    const escape = decodeStringEscape(token.content, index);
    decoded += escape.value;
    index = escape.next;
  }
  return decoded;
};

const decodeStringEscape = (content: string, index: number): { value: string; next: number } => {
  const escape = content[index + 1];
  if (escape === '\n') return { value: '', next: index + 2 };
  if (escape === '\r' && content[index + 2] === '\n') return { value: '', next: index + 3 };
  if (/[0-7]/.test(escape)) {
    const octal = (/^[0-7]{1,3}/.exec(content.slice(index + 1)) as RegExpExecArray)[0];
    return {
      value: String.fromCodePoint(Number.parseInt(octal, 8)),
      next: index + octal.length + 1,
    };
  }
  if (escape === 'x' || escape === 'u' || escape === 'U')
    return decodeHexadecimalEscape(content, index, escape);
  const simple = (
    {
      a: '\u0007',
      b: '\b',
      f: '\f',
      n: '\n',
      r: '\r',
      t: '\t',
      v: '\v',
      '\\': '\\',
      "'": "'",
      '"': '"',
    } as Record<string, string>
  )[escape];
  return { value: simple ?? `\\${escape}`, next: index + 2 };
};

const decodeHexadecimalEscape = (
  content: string,
  index: number,
  escape: 'x' | 'u' | 'U',
): { value: string; next: number } => {
  const length = escape === 'x' ? 2 : escape === 'u' ? 4 : 8;
  const hexadecimal = content.slice(index + 2, index + 2 + length);
  if (hexadecimal.length !== length || !new RegExp(`^[\\da-fA-F]{${length}}$`).test(hexadecimal))
    throwSyntaxError(`truncated \\${escape}${length === 2 ? 'XX' : ''} escape`);
  const codePoint = Number.parseInt(hexadecimal, 16);
  if (codePoint > 0x10ffff) throwSyntaxError('illegal Unicode character');
  return { value: String.fromCodePoint(codePoint), next: index + length + 2 };
};

/**
 * Reports whether an expression consists entirely of valid Python string tokens.
 *
 * @param {string} value - Candidate expression.
 * @returns {boolean} Whether string-token parsing consumes the complete source.
 * @throws {SyntaxError} When a recognized string expression is malformed.
 */
export const isStringExpression = (value: string): boolean => {
  return parseStringSequence(value) !== undefined;
};

/**
 * Reports whether a string expression can be represented as a JavaScript string.
 *
 * @param {string} value - Candidate expression.
 * @returns {boolean} Whether only plain, raw, or Unicode string prefixes occur.
 * @throws {SyntaxError} When a recognized string expression is malformed.
 */
export const isSupportedStringExpression = (value: string): boolean => {
  return parseStringSequence(value)?.supported === true;
};
