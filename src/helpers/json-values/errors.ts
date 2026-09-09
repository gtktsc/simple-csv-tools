import {
  innermostJsonContainerAt,
  invalidNumberSuffixPosition,
  invalidUnicodeEscapePosition,
  isCompleteJsonValue,
  jsonDecodeAt,
  jsonStringState,
  jsonSyntaxPosition,
  jsonValueStartPosition,
  previousNonWhitespacePosition,
} from '@helpers/json-values/error-positions';
import type { TransformedJson } from '@helpers/json-values/types';

/**
 * Translate native JSON.parse failures into diagnostics with original source positions.
 *
 * @param {string} input - Original JSON source.
 * @param {TransformedJson} transformed - Parser source and original-position mapping.
 * @param {string} jsMessage - Native runtime error text.
 * @returns {string} Categorized message with original line, column, and offset.
 */
export const jsonDecodeMessage = (
  input: string,
  transformed: TransformedJson,
  jsMessage: string,
): string => {
  const transformedPosition = jsonSyntaxPosition(transformed.source, jsMessage);
  const position =
    transformed.originalPositions[
      Math.min(transformedPosition, transformed.originalPositions.length - 1)
    ];
  const categorized = categorizedJsonDecodeMessage(input, jsMessage, position);
  if (categorized !== undefined) return categorized;

  const firstToken = input.search(/\S/);
  const firstChar = input.charAt(firstToken);
  if (firstToken >= 0 && !['[', '{', '"'].includes(firstChar) && !/[\d-]/.test(firstChar)) {
    return jsonDecodeAt('Expecting value', input, firstToken);
  }

  return jsonDecodeAt('Expecting value', input, jsonValueStartPosition(input, position));
};

const categorizedJsonDecodeMessage = (
  input: string,
  message: string,
  position: number,
): string | undefined =>
  unexpectedJsonEnd(input, message) ??
  trailingCommaMessage(input, position) ??
  jsonDelimiterMessage(input, message, position) ??
  jsonTokenMessage(input, message, position) ??
  jsonNumberMessage(input, message, position);

const unexpectedJsonEnd = (input: string, message: string): string | undefined => {
  if (!/Unexpected end of JSON input/.test(message)) return undefined;
  const stringState = jsonStringState(input);
  return stringState.open
    ? jsonDecodeAt('Unterminated string starting at', input, stringState.start)
    : jsonDecodeAt('Expecting value', input, jsonValueStartPosition(input, input.length));
};

const trailingCommaMessage = (input: string, position: number): string | undefined => {
  const comma = trailingCommaBeforeClose(input, position);
  if (comma === undefined) return undefined;
  const container = innermostJsonContainerAt(input, position);
  if (input[position] === ']' && container === 'array')
    return jsonDecodeAt('Illegal trailing comma before end of array', input, comma);
  if (input[position] === '}' && container === 'object')
    return jsonDecodeAt('Illegal trailing comma before end of object', input, comma);
  return undefined;
};

const jsonDelimiterMessage = (
  input: string,
  message: string,
  position: number,
): string | undefined => {
  if (/Expected property name or '}'|Expected double-quoted property name/.test(message))
    return jsonDecodeAt('Expecting property name enclosed in double quotes', input, position);
  if (/Expected ':' after property name/.test(message))
    return jsonDecodeAt("Expecting ':' delimiter", input, position);
  if (
    /Expected ',' or ']' after array element|Expected ',' or '}' after property value/.test(message)
  )
    return jsonDecodeAt("Expecting ',' delimiter", input, position);
  if (/Unexpected non-whitespace character after JSON/.test(message))
    return jsonDecodeAt('Extra data', input, position);
  return undefined;
};

const jsonTokenMessage = (input: string, message: string, position: number): string | undefined => {
  if (/Unterminated string/.test(message))
    return jsonDecodeAt('Unterminated string starting at', input, jsonStringState(input).start);
  if (/Bad escaped character/.test(message))
    return jsonDecodeAt('Invalid \\escape', input, Math.max(0, position - 1));
  if (/Bad control character/.test(message))
    return jsonDecodeAt('Invalid control character at', input, position);
  if (/Bad Unicode escape/.test(message))
    return jsonDecodeAt(
      'Invalid \\uXXXX escape',
      input,
      invalidUnicodeEscapePosition(input, position),
    );
  return undefined;
};

const jsonNumberMessage = (
  input: string,
  message: string,
  position: number,
): string | undefined => {
  if (/Unexpected number/.test(message)) {
    const valueStart = jsonValueStartPosition(input, position);
    return isCompleteJsonValue(input.slice(valueStart, position))
      ? jsonDecodeAt("Expecting ',' delimiter", input, position)
      : jsonDecodeAt('Expecting value', input, valueStart);
  }
  if (/Unterminated fractional number|Exponent part is missing a number/.test(message)) {
    const suffix = invalidNumberSuffixPosition(input, position);
    return jsonDecodeAt(
      innermostJsonContainerAt(input, suffix) === undefined
        ? 'Extra data'
        : "Expecting ',' delimiter",
      input,
      suffix,
    );
  }
  if (/No number after minus sign/.test(message))
    return jsonDecodeAt('Expecting value', input, previousNonWhitespacePosition(input, position));
  return undefined;
};

const trailingCommaBeforeClose = (input: string, position: number): number | undefined => {
  if (input[position] !== ']' && input[position] !== '}') {
    return undefined;
  }
  const previous = previousNonWhitespacePosition(input, position);
  return input.charAt(previous) === ',' ? previous : undefined;
};
