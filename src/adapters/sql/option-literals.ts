import { parseNumber, validateMalformedNumber } from '@adapters/sql/option-numbers';
import {
  defineSqlOptionProperty,
  splitFirstTopLevel,
  splitTopLevel,
  sqlOptionPropertyKey,
} from '@adapters/sql/option-properties';
import {
  isStringExpression,
  isSupportedStringExpression,
  parseStringSequence,
  readStringToken,
  validateStringPrefix,
} from '@adapters/sql/option-strings';
import { throwSyntaxError } from '@adapters/sql/option-syntax-error';
import type { SqlOptionValue } from '@csv-types/sql';

const EXPRESSION_KEYWORDS = new Set([
  'and',
  'assert',
  'else',
  'for',
  'if',
  'in',
  'is',
  'lambda',
  'not',
  'or',
  'pass',
]);

const STATEMENT_PREFIX =
  /^(?:assert|break|class|continue|def|del|elif|from|global|import|nonlocal|pass|raise|return|try|while|with|yield)\b/;

/**
 * Parses one SQL option value using Python literal-expression semantics.
 *
 * Supported scalars and containers become JavaScript values; syntactically valid
 * but unsupported expressions remain their original source text.
 *
 * @param {string} source - Untrusted option expression supplied by the CLI.
 * @returns {SqlOptionValue} Parsed literal or preserved unsupported expression.
 * @throws {SyntaxError} When the source is not a valid Python expression shape.
 */
export const parseLiteral = (source: string): SqlOptionValue => {
  return parseLiteralValue(source, false);
};

const parseLiteralValue = (source: string, allowComprehension: boolean): SqlOptionValue => {
  const value = source.trim();
  if (value === '') throwSyntaxError('invalid syntax', 0);
  validateStringPrefix(value);
  const stringSequence = parseStringSequence(value, allowComprehension);
  if (stringSequence) return stringSequence.supported ? stringSequence.value : source;
  validateLiteralSyntax(value);
  const numericValue = parseNumber(value);
  if (numericValue !== undefined) return numericValue;
  validateMalformedNumber(value);
  validateStandaloneSyntax(value, allowComprehension);
  const primitive = parsePrimitiveLiteral(value);
  if (primitive.matched) return primitive.value;
  return parseContainerLiteral(value, source);
};

type LiteralMatch = { matched: true; value: SqlOptionValue } | { matched: false };

const parsePrimitiveLiteral = (value: string): LiteralMatch => {
  if (value === 'True') return { matched: true, value: true };
  if (value === 'False') return { matched: true, value: false };
  if (value === 'None') return { matched: true, value: null };
  return { matched: false };
};

const parseContainerLiteral = (value: string, source: string): SqlOptionValue => {
  if (value.startsWith('[') && value.endsWith(']')) {
    const body = value.slice(1, -1).trim();
    return parseSequence(body, source, true);
  }
  if (value.startsWith('(') && value.endsWith(')')) {
    const body = value.slice(1, -1).trim();
    if (body === '') return [];
    if (splitTopLevel(body, ',').length === 1) {
      const parsed = parseLiteralValue(body, true);
      return isUnsupportedLiteral(body, parsed) ? source : parsed;
    }
    return parseSequence(body, source, true);
  }
  if (value.startsWith('{') && value.endsWith('}')) {
    return parseObjectLiteral(value.slice(1, -1).trim(), source);
  }
  if (splitTopLevel(value, ',').length > 1) {
    return parseSequence(value, source, false);
  }
  return source;
};

const parseObjectLiteral = (body: string, source: string): SqlOptionValue => {
  const object: Record<string, SqlOptionValue> = {};
  for (const entry of splitContainerEntries(body)) {
    const [key, child] = splitFirstTopLevel(entry, ':');
    if (child === undefined) return source;
    if (key === '' || child.startsWith(':')) throwSyntaxError();
    if (child === '') throwSyntaxError("expression expected after dictionary key and ':'");
    const parsedKey = parseLiteralValue(key, true);
    if (isUnsupportedLiteral(key, parsedKey)) return source;
    const parsedChild = parseLiteralValue(child, true);
    if (isUnsupportedLiteral(child, parsedChild)) return source;
    defineSqlOptionProperty(object, sqlOptionPropertyKey(parsedKey), parsedChild);
  }
  return object;
};

const parseSequence = (
  body: string,
  source: string,
  allowComprehension: boolean,
): SqlOptionValue => {
  const items: SqlOptionValue[] = [];
  for (const entry of splitContainerEntries(body)) {
    const parsed = parseLiteralValue(entry, allowComprehension);
    if (isUnsupportedLiteral(entry, parsed)) return source;
    items.push(parsed);
  }
  return items;
};

const validateStandaloneSyntax = (value: string, allowComprehension: boolean): void => {
  if (value.startsWith('#') || EXPRESSION_KEYWORDS.has(value) || STATEMENT_PREFIX.test(value)) {
    throwSyntaxError();
  }
  if (!allowComprehension && splitTopLevelWhitespace(value).includes('for')) throwSyntaxError();
  if (/^[+\-*/%@&|^~<>=:]+$/.test(value) || /[+\-*/%@&|^~<>=:]$/.test(value)) {
    throwSyntaxError();
  }
  validateContainerEntrySyntax(value, 'invalid syntax');
};

const splitContainerEntries = (body: string): string[] => {
  if (body === '') return [];
  const entries = splitTopLevel(body, ',');
  if (entries.at(-1) === '') entries.pop();
  if (entries.some((entry) => entry === '')) {
    throwSyntaxError();
  }
  for (const entry of entries) validateContainerEntrySyntax(entry);
  return entries;
};

const validateLiteralSyntax = (value: string): void => {
  const delimiters: string[] = [];
  for (let index = 0; index < value.length; ) {
    const stringToken = readStringToken(value, index);
    if (stringToken) {
      index = stringToken.end;
      continue;
    }
    const char = value[index];
    if ('([{'.includes(char)) {
      delimiters.push(char);
    } else {
      const expected = ({ ')': '(', ']': '[', '}': '{' } as Record<string, string>)[char];
      if (!expected) {
        index += 1;
        continue;
      }
      const opening = delimiters.at(-1);
      if (opening !== expected) {
        throwSyntaxError(
          opening
            ? `closing parenthesis '${char}' does not match opening parenthesis '${opening}'`
            : `unmatched '${char}'`,
        );
      }
      delimiters.pop();
    }
    index += 1;
  }
  const opening = delimiters.at(-1);
  if (opening) throwSyntaxError(`'${opening}' was never closed`);
};

const validateContainerEntrySyntax = (
  entry: string,
  message = 'invalid syntax. Perhaps you forgot a comma?',
): void => {
  const parts = splitTopLevelWhitespace(entry);
  const conditionalIndex = parts.indexOf('if');
  const comprehensionIndex = parts.indexOf('for');
  if (
    conditionalIndex >= 0 &&
    (comprehensionIndex < 0 || conditionalIndex < comprehensionIndex) &&
    parts.indexOf('else', conditionalIndex + 1) < 0
  ) {
    throwSyntaxError("expected 'else' after 'if' expression");
  }
  for (let index = 1; index < parts.length; index += 1) {
    const previous = parts[index - 1];
    const current = parts[index];
    if (/^[+\-*/%@&|^~<>=:]+$/.test(previous) && /^[*/%@&|^<>=:]/.test(current)) {
      throwSyntaxError(message);
    }
    if (!isAtom(previous) || !isAtom(current)) continue;
    if (isStringExpression(previous) && isStringExpression(current)) continue;
    if (current.startsWith('(') || current.startsWith('[')) continue;
    throwSyntaxError(message);
  }
};

const splitTopLevelWhitespace = (value: string): string[] => {
  const parts: string[] = [];
  let start = 0;
  let depth = 0;
  for (let index = 0; index < value.length; ) {
    const stringToken = readStringToken(value, index);
    if (stringToken) {
      index = stringToken.end;
      continue;
    }
    const char = value[index];
    if ('([{'.includes(char)) {
      depth += 1;
    } else if (')]}'.includes(char)) {
      depth -= 1;
    } else if (/\s/.test(char) && depth === 0) {
      if (start < index) parts.push(value.slice(start, index));
      start = index + 1;
    }
    index += 1;
  }
  parts.push(value.slice(start));
  return parts;
};

const isAtom = (value: string): boolean => {
  if (isStringExpression(value)) return true;
  if (/^(?:True|False|None)$/.test(value)) return true;
  if (/^[A-Za-z_]\w*$/.test(value)) {
    return !EXPRESSION_KEYWORDS.has(value);
  }
  if (
    /^[+-]?(?:0[xX][\da-fA-F](?:_?[\da-fA-F])*|0[bB][01](?:_?[01])*|0[oO][0-7](?:_?[0-7])*|(?:\d(?:_?\d)*)?(?:\.\d(?:_?\d)*)|\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/.test(
      value,
    )
  ) {
    return true;
  }
  return /^(?:\(.*\)|\[.*\]|\{.*\})$/s.test(value);
};

const isUnsupportedLiteral = (source: string, value: SqlOptionValue): boolean => {
  return typeof value === 'string' && value === source && !isSupportedStringExpression(source);
};
