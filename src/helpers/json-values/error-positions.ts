import { transformJson, updateJsonContainers } from '@helpers/json-values/transform';

/**
 * Locate the closest non-whitespace character before a source offset.
 *
 * @param {string} input - Original JSON source.
 * @param {number} position - Exclusive offset from which to search backward.
 * @returns {number} Character index, or -1 when no earlier token exists.
 */
export const previousNonWhitespacePosition = (input: string, position: number): number => {
  let index = Math.min(position - 1, input.length - 1);
  while (index >= 0 && /\s/.test(input.charAt(index))) {
    index -= 1;
  }
  return index;
};

/**
 * Locate the Unicode escape marker preceding a parser error.
 *
 * @param {string} input - Original JSON source.
 * @param {number} position - Parser-reported error offset.
 * @returns {number} Index of the escape's `u` marker.
 */
export const invalidUnicodeEscapePosition = (input: string, position: number): number =>
  input.lastIndexOf('\\u', position) + 1;

/**
 * Locate the decimal or exponent suffix that made a JSON number incomplete.
 *
 * @param {string} input - Original JSON source.
 * @param {number} position - Parser-reported offset after the invalid token.
 * @returns {number} Start of the invalid suffix.
 */
export const invalidNumberSuffixPosition = (input: string, position: number): number => {
  const prefix = input.slice(0, position);
  const suffix = /\d(\.|[eE][+-]?)$/.exec(prefix)?.[1] as string;
  return position - suffix.length;
};

/**
 * Determine which JSON container owns a source position while ignoring string contents.
 *
 * @param {string} input - Original JSON source.
 * @param {number} position - Exclusive scan boundary.
 * @returns {'array' | 'object' | undefined} Innermost open container, if any.
 */
export const innermostJsonContainerAt = (
  input: string,
  position: number,
): 'array' | 'object' | undefined => {
  const containers: Array<'array' | 'object'> = [];
  let inString = false;
  let escaped = false;
  for (let index = 0; index < position; index += 1) {
    const character = input.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') inString = true;
    else updateJsonContainers(containers, character);
  }
  return containers.at(-1);
};

/**
 * Find the first character of the JSON value containing a parser offset.
 *
 * @param {string} input - Original JSON source.
 * @param {number} position - Parser-reported error offset.
 * @returns {number} Start offset for the current top-level, property, or array value.
 */
export const jsonValueStartPosition = (input: string, position: number): number => {
  const containers: Array<'array' | 'object'> = [];
  let inString = false;
  let escaped = false;
  const firstToken = input.search(/\S/);
  let valueStart = firstToken >= 0 ? firstToken : input.length;
  for (let index = 0; index < position; index += 1) {
    const character = input.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (
      character === '[' ||
      character === ':' ||
      (character === ',' && containers.at(-1) === 'array')
    ) {
      valueStart = nextNonWhitespacePosition(input, index + 1);
    }
    updateJsonContainers(containers, character);
  }
  return valueStart;
};

/**
 * Extract a stable source offset from version-dependent JavaScript JSON errors.
 *
 * @param {string} input - Original JSON source.
 * @param {string} message - Native JSON.parse error text.
 * @returns {number} Best matching source offset.
 */
export const jsonSyntaxPosition = (input: string, message: string): number => {
  const position = /position (\d+)/.exec(message)?.[1];
  if (position !== undefined) return Number(position);
  const unexpectedToken = /Unexpected token '([^']+)'/.exec(message)?.[1];
  return unexpectedToken ? unexpectedJsonTokenPosition(input, unexpectedToken) : input.length;
};

const unexpectedJsonTokenPosition = (input: string, token: string): number => {
  let inString = false;
  let escaped = false;
  let position = Math.max(0, input.search(/\S/));
  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index);
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (input.startsWith(token, index)) {
      position = index;
      if (isUnexpectedTokenCandidate(input, token, index)) break;
    }
  }
  return position;
};

const isUnexpectedTokenCandidate = (input: string, token: string, position: number): boolean => {
  const previous = previousNonWhitespacePosition(input, position);
  if (token === ',') {
    return previous < 0 || ['[', '{', ':', ','].includes(input.charAt(previous));
  }
  if (token === ':') {
    return (
      previous < 0 ||
      input.charAt(previous) === ':' ||
      innermostJsonContainerAt(input, position) !== 'object'
    );
  }
  if (token === '[' || token === '{') {
    const previousCharacter = input.charAt(previous);
    const isValuePosition =
      previous < 0 ||
      previousCharacter === '[' ||
      previousCharacter === ':' ||
      (previousCharacter === ',' && innermostJsonContainerAt(input, position) === 'array');
    return !isValuePosition;
  }
  return true;
};

/**
 * Scan whether JSON source ends inside a string and retain its opening offset.
 *
 * @param {string} input - Original JSON source.
 * @returns {{ open: boolean; start: number }} Final string state and opening quote position.
 */
export const jsonStringState = (input: string): { open: boolean; start: number } => {
  let inString = false;
  let escaped = false;
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const char = input.charAt(index);
    if (!inString && char === '"') {
      inString = true;
      escaped = false;
      start = index;
      continue;
    }
    if (!inString) continue;
    if (escaped) escaped = false;
    else if (char === '\\') escaped = true;
    else if (char === '"') inString = false;
  }
  return { open: inString, start };
};

/**
 * Append Python-style line, column, and character coordinates to a JSON error.
 *
 * @param {string} message - Categorized diagnostic prefix.
 * @param {string} input - Original JSON source.
 * @param {number} position - Zero-based source offset.
 * @returns {string} Diagnostic with one-based line and column coordinates.
 */
export const jsonDecodeAt = (message: string, input: string, position: number): string => {
  const safePosition = Math.max(0, Math.min(position, input.length));
  const before = input.slice(0, safePosition);
  const line = before.split('\n').length;
  const previousLineBreak = before.lastIndexOf('\n');
  const column = safePosition - previousLineBreak;
  return `${message}: line ${line} column ${column} (char ${safePosition})`;
};

/**
 * Test whether source becomes one complete value after supported constant transformation.
 *
 * @param {string} input - Candidate JSON fragment.
 * @returns {boolean} Whether JSON.parse consumes it successfully.
 */
export const isCompleteJsonValue = (input: string): boolean => {
  try {
    JSON.parse(transformJson(input).source);
    return true;
  } catch {
    return false;
  }
};

const nextNonWhitespacePosition = (input: string, position: number): number => {
  let index = position;
  while (index < input.length && /\s/.test(input.charAt(index))) index += 1;
  return index;
};
