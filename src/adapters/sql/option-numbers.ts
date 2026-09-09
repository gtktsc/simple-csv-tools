import { throwSyntaxError } from '@adapters/sql/option-syntax-error';

type NumberMatch = { matched: true; value: number | bigint | undefined } | { matched: false };

const MAX_SAFE_INTEGER = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Parses a supported Python integer or floating-point literal exactly where possible.
 *
 * Integers outside JavaScript's safe range become bigint values; underscores and
 * binary, octal, and hexadecimal prefixes follow Python syntax.
 *
 * @param {string} value - Trimmed candidate literal.
 * @returns {number | bigint | undefined} Parsed numeric value, or undefined without a match.
 * @throws {SyntaxError} When a recognized integer spelling is invalid.
 */
export const parseNumber = (value: string): number | bigint | undefined => {
  const unary = parseUnaryNumber(value);
  if (unary.matched) return unary.value;
  const integer = parseInteger(value);
  if (integer !== undefined) return integer;
  return isFloatingPointLiteral(value) ? Number(value.replaceAll('_', '')) : undefined;
};

const parseUnaryNumber = (value: string): NumberMatch => {
  const groupedUnary = /^([+-])[ \t]*(\(.*\))$/s.exec(value);
  if (groupedUnary) {
    const operandSource = unwrapNumberGrouping(groupedUnary[2]);
    if (operandSource !== undefined && !/^[+-]/.test(operandSource)) {
      const operand = parseNumber(operandSource);
      if (operand !== undefined)
        return { matched: true, value: applySign(groupedUnary[1], operand) };
    }
  }
  const spacedUnary = /^([+-])[ \t]+(.+)$/.exec(value);
  if (spacedUnary) {
    const operand = parseNumber(spacedUnary[2]);
    return {
      matched: true,
      value: operand === undefined ? undefined : applySign(spacedUnary[1], operand),
    };
  }
  return { matched: false };
};

const parseInteger = (value: string): number | bigint | undefined => {
  const base =
    /^([+-]?)(0[xX]_?[\da-fA-F](?:_?[\da-fA-F])*|0[bB]_?[01](?:_?[01])*|0[oO]_?[0-7](?:_?[0-7])*)$/.exec(
      value,
    );
  if (base) {
    const literal = base[2].replaceAll('_', '');
    const magnitude = BigInt(`${literal.slice(0, 2).toLowerCase()}${literal.slice(2)}`);
    return narrowInteger(base[1] === '-' ? -magnitude : magnitude);
  }
  const decimal = /^([+-]?)(\d(?:_?\d)*)$/.exec(value);
  if (decimal) {
    const digits = decimal[2].replaceAll('_', '');
    if (digits.length > 1 && digits.startsWith('0') && /[1-9]/.test(digits)) {
      throwSyntaxError(
        'leading zeros in decimal integer literals are not permitted; use an 0o prefix for octal integers',
      );
    }
    const magnitude = BigInt(digits);
    return narrowInteger(decimal[1] === '-' ? -magnitude : magnitude);
  }
  return undefined;
};

const isFloatingPointLiteral = (value: string): boolean =>
  /^[+-]?\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)$/.test(value) ||
  /^[+-]?(?:(?:\d(?:_?\d)*)?\.\d(?:_?\d)*|\d(?:_?\d)*\.)(?:[eE][+-]?\d(?:_?\d)*)?$/.test(value);

const unwrapNumberGrouping = (value: string): string | undefined => {
  let current = value.trim();
  let unwrapped = false;
  while (current.startsWith('(') && current.endsWith(')')) {
    let depth = 0;
    let closesAtEnd = false;
    for (let index = 0; index < current.length; index += 1) {
      if (current[index] === '(') depth += 1;
      else if (current[index] === ')') depth -= 1;
      if (depth === 0) {
        closesAtEnd = index === current.length - 1;
        break;
      }
    }
    if (!closesAtEnd) return undefined;
    current = current.slice(1, -1).trim();
    unwrapped = true;
  }
  return unwrapped ? current : undefined;
};

const applySign = (sign: string, value: number | bigint): number | bigint =>
  sign === '-' ? -value : value;
const narrowInteger = (value: bigint): number | bigint =>
  value >= -MAX_SAFE_INTEGER && value <= MAX_SAFE_INTEGER ? Number(value) : value;

/**
 * Rejects malformed source that resembles a Python numeric literal.
 *
 * Non-numeric expressions pass through so the broader literal parser can preserve them.
 *
 * @param {string} value - Trimmed expression that did not parse as a number.
 * @returns {void}
 * @throws {SyntaxError} When the expression is a malformed numeric literal.
 */
export const validateMalformedNumber = (value: string): void => {
  if (/^[+-][ \t]*\r?\n/.test(value)) throwSyntaxError();
  const compactSign = value.replace(/^([+-])\s+/, '$1');
  if (/^[A-Za-z_]\w*\s*=(?!=)/.test(compactSign)) throwSyntaxError();
  if (/^[+-]?\d(?:_?\d)*%%/.test(compactSign)) throwSyntaxError();
  if (/^[+-]?\d(?:_?\d)*(?:\+\*|\*\/)\d/.test(compactSign)) throwSyntaxError();
  if (
    /^[+-]?(?:(?:\d(?:_?\d)*\.\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?)|(?:\d(?:_?\d)*\.[eE][+-]?\d(?:_?\d)*)|(?:\d(?:_?\d)*[eE][+-]?\d(?:_?\d)*)|(?:\.\d(?:_?\d)*(?:[eE][+-]?\d(?:_?\d)*)?))\.[A-Za-z_]\w*/.test(
      compactSign,
    )
  )
    return;
  if (/^[+-]?\d(?:_?\d)*\.[A-Za-z_]/.test(compactSign)) throwSyntaxError('invalid decimal literal');
  const base = /^[+-]?0([xXbBoO])/.exec(compactSign);
  if (base && validateMalformedBaseNumber(compactSign, base)) return;
  if (/^[+-]?(?:\d|\.\d)[\dA-Za-z_.]*$/.test(compactSign) && !/[jJ]$/.test(compactSign)) {
    throwSyntaxError('invalid decimal literal');
  }
};

const validateMalformedBaseNumber = (value: string, base: RegExpExecArray): boolean => {
  const baseKind = base[1].toLowerCase();
  const kind = baseKind === 'x' ? 'hexadecimal' : baseKind === 'b' ? 'binary' : 'octal';
  const digitPattern = baseKind === 'x' ? '[\\da-fA-F]' : baseKind === 'b' ? '[01]' : '[0-7]';
  const digitToken = new RegExp(`^_?${digitPattern}(?:_?${digitPattern})*`).exec(
    value.slice(base[0].length),
  );
  if (digitToken) {
    const suffix = value.slice(base[0].length + digitToken[0].length);
    if (/^\.[A-Za-z_]\w*/.test(suffix) || /^[\s+\-*/%@&|^~<>=:,()[\]]/.test(suffix)) return true;
  }
  return throwSyntaxError(`invalid ${kind} literal`);
};
