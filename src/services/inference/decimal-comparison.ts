type ExactDecimal =
  | { kind: 'finite'; sign: -1 | 0 | 1; digits: string; exponent: bigint }
  | { kind: 'infinity'; sign: -1 | 1 };

/**
 * Compare valid ASCII decimal or infinity tokens without IEEE-754 rounding.
 *
 * @param {string} left - Valid decimal token, already normalized by the caller.
 * @param {string} right - Valid decimal token, already normalized by the caller.
 * @returns {number} Negative, zero, or positive comparison result.
 */
export const compareDecimalValues = (left: string, right: string): number =>
  compareDecimals(exactDecimal(left), exactDecimal(right));

const compareNumbers = (left: number, right: number): number =>
  left === right ? 0 : left < right ? -1 : 1;

const exactDecimal = (normalized: string): ExactDecimal => {
  const infinity = /^([+-]?)(?:inf(?:inity)?)$/i.exec(normalized);
  if (infinity) return { kind: 'infinity', sign: infinity[1] === '-' ? -1 : 1 };
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(
    normalized,
  ) as RegExpExecArray;
  const fractional = match[3] ?? match[4] ?? '';
  const digits = `${match[2] ?? '0'}${fractional}`.replace(/^0+/, '') || '0';
  if (digits === '0') return { kind: 'finite', sign: 0, digits, exponent: 0n };
  return {
    kind: 'finite',
    sign: match[1] === '-' ? -1 : 1,
    digits,
    exponent: BigInt(match[5] ?? '0') - BigInt(fractional.length),
  };
};

const compareDecimals = (left: ExactDecimal, right: ExactDecimal): number => {
  if (left.kind === 'infinity' || right.kind === 'infinity') {
    if (left.kind === 'infinity' && right.kind === 'infinity')
      return compareNumbers(left.sign, right.sign);
    return left.kind === 'infinity' ? left.sign : -right.sign;
  }
  if (left.sign !== right.sign) return compareNumbers(left.sign, right.sign);
  if (left.sign === 0) return 0;
  const absolute = compareAbsoluteDecimals(left, right);
  return left.sign === -1 ? -absolute : absolute;
};

const compareAbsoluteDecimals = (
  left: Extract<ExactDecimal, { kind: 'finite' }>,
  right: Extract<ExactDecimal, { kind: 'finite' }>,
): number => {
  const leftMagnitude = BigInt(left.digits.length) + left.exponent;
  const rightMagnitude = BigInt(right.digits.length) + right.exponent;
  if (leftMagnitude !== rightMagnitude) return leftMagnitude < rightMagnitude ? -1 : 1;
  const length = Math.max(left.digits.length, right.digits.length);
  for (let index = 0; index < length; index += 1) {
    const leftDigit = left.digits[index] ?? '0';
    const rightDigit = right.digits[index] ?? '0';
    if (leftDigit !== rightDigit) return leftDigit < rightDigit ? -1 : 1;
  }
  return 0;
};
