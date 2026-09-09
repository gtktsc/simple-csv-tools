import iconv from 'iconv-lite';

import type { DbfField } from '@adapters/dbf/types';

/**
 * Decodes one fixed-width DBF field to CSV field text.
 *
 * Binary numeric and temporal formats bypass character decoding; blank values
 * remain empty and invalid values preserve dbfread-style diagnostics.
 *
 * @param {Buffer} raw - Exact field-width bytes from a record.
 * @param {DbfField} field - Descriptor controlling binary or text interpretation.
 * @param {string} encoding - Character encoding for text-backed fields.
 * @returns {string} CSV-compatible field representation.
 * @throws {Error} When bytes do not satisfy the declared DBF field type.
 */
export const formatDbfValue = (raw: Buffer, field: DbfField, encoding: string): string => {
  const binaryValue = formatBinaryDbfValue(raw, field, encoding);
  if (binaryValue !== undefined) return binaryValue;

  const text = iconv.decode(raw, encoding).trim();
  if (text === '') return '';
  if (field.type === 'L') return formatDbfLogical(raw, text);
  if (field.type === 'D') return formatDbfDate(raw);
  return formatDbfNumber(raw, field, encoding);
};

const formatBinaryDbfValue = (
  raw: Buffer,
  field: DbfField,
  encoding: string,
): string | undefined => {
  if ((field.type === 'I' || field.type === '+') && raw.length >= 4) {
    return String(raw.readInt32LE(0));
  }
  if (field.type === 'O' || field.type === 'B') {
    return formatDbfFloat(raw.readDoubleLE(0));
  }
  if (field.type === 'T' || field.type === '@') {
    return formatDbfTimestamp(raw);
  }
  if (field.type === 'Y') {
    return formatDbfCurrency(raw.readBigInt64LE(0));
  }
  if (field.type === '0') {
    return dbfBytesLiteral(raw);
  }
  if (field.type === 'C' || field.type === 'V') {
    return iconv.decode(trimRightDbfText(raw), encoding);
  }
  return undefined;
};

const formatDbfLogical = (raw: Buffer, text: string): string => {
  if (/^[TtYy]$/.test(text)) return 'True';
  if (/^[FfNn]$/.test(text)) return 'False';
  if (text === '?') return '';
  throw new Error(`ValueError: Illegal value for logical field: ${dbfBytesLiteral(raw)}`);
};

const formatDbfNumber = (raw: Buffer, field: DbfField, encoding: string): string => {
  const unpadded = stripDbfNumberPadding(raw);
  if (unpadded.length === 0) return '';

  const text = iconv.decode(unpadded, encoding);
  if (field.type === 'N' && /^[+-]?\d+$/.test(text)) {
    return canonicalDbfInteger(text);
  }

  const floatText = field.type === 'N' ? text.replaceAll(',', '.') : text;
  const value = parseDbfFloat(floatText);
  if (value === undefined) {
    throw new Error(
      `ValueError: could not convert string to float: ${dbfBytesLiteral(Buffer.from(floatText, 'ascii'))}`,
    );
  }
  return formatDbfFloat(value);
};

const parseDbfFloat = (text: string): number | undefined => {
  const normalized = text.trim().toLowerCase();
  if (/^[+-]?nan$/.test(normalized)) return Number.NaN;
  if (/^\+?(?:inf|infinity)$/.test(normalized)) return Number.POSITIVE_INFINITY;
  if (/^-(?:inf|infinity)$/.test(normalized)) return Number.NEGATIVE_INFINITY;
  const value = Number(text);
  return Number.isFinite(value) ? value : undefined;
};

const formatDbfFloat = (value: number): string => {
  if (Number.isNaN(value)) return 'nan';
  if (value === Number.POSITIVE_INFINITY) return 'inf';
  if (value === Number.NEGATIVE_INFINITY) return '-inf';
  if (Object.is(value, -0)) return '-0.0';
  const absolute = Math.abs(value);
  const formatted =
    absolute !== 0 && (absolute < 1e-4 || absolute >= 1e16)
      ? value
          .toExponential()
          .replace(
            /e([+-]?)(\d+)$/,
            (_match, sign: string, exponent: string) =>
              `e${sign || '+'}${exponent.padStart(2, '0')}`,
          )
      : String(value);
  return Number.isInteger(value) && !formatted.includes('.') && !formatted.includes('e')
    ? `${formatted}.0`
    : formatted;
};

const canonicalDbfInteger = (text: string): string => {
  const sign = text.startsWith('-') ? '-' : '';
  const unsigned = text.replace(/^[+-]/, '');
  const normalized = unsigned.replace(/^0+(?=\d)/, '');
  return normalized === '0' ? '0' : `${sign}${normalized}`;
};

const stripDbfNumberPadding = (raw: Buffer): Buffer => {
  let start = 0;
  let end = raw.length;
  while (start < end && isAsciiWhitespace(raw[start])) start += 1;
  while (end > start && isAsciiWhitespace(raw[end - 1])) end -= 1;
  while (start < end && raw[start] === 0x2a) start += 1;
  while (end > start && raw[end - 1] === 0x2a) end -= 1;
  return raw.subarray(start, end);
};

const isAsciiWhitespace = (byte: number): boolean => {
  return byte === 0x20 || (byte >= 0x09 && byte <= 0x0d);
};

const trimRightDbfText = (raw: Buffer): Buffer => {
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === 0x00 || raw[end - 1] === 0x20)) end -= 1;
  return raw.subarray(0, end);
};

const formatDbfDate = (raw: Buffer): string => {
  const year = parseDbfDatePart(raw.subarray(0, 4));
  const month = parseDbfDatePart(raw.subarray(4, 6));
  const day = parseDbfDatePart(raw.subarray(6, 8));
  if (
    year !== undefined &&
    month !== undefined &&
    day !== undefined &&
    validDbfDate(year, month, day)
  ) {
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }
  if ([...raw].every((byte) => byte === 0x20 || byte === 0x30)) return '';
  throw new Error(`ValueError: invalid date ${dbfBytesLiteral(raw)}`);
};

const parseDbfDatePart = (raw: Buffer): number | undefined => {
  const text = raw.toString('ascii').trim();
  return /^[+-]?\d+$/.test(text) ? Number(text) : undefined;
};

const formatDbfTimestamp = (raw: Buffer): string => {
  if ([...raw].every((byte) => byte === 0x20)) return '';
  const julianDay = raw.readUInt32LE(0);
  if (julianDay === 0) return '';
  const milliseconds = raw.readUInt32LE(4);
  const value = new Date((julianDay - 2_440_588) * 86_400_000 + milliseconds);
  const iso = value.toISOString();
  const fractional = value.getUTCMilliseconds();
  return fractional === 0
    ? iso.slice(0, 19)
    : `${iso.slice(0, 19)}.${String(fractional).padStart(3, '0')}000`;
};

const formatDbfCurrency = (value: bigint): string => {
  const sign = value < 0n ? '-' : '';
  const unsigned = value < 0n ? -value : value;
  const integer = unsigned / 10_000n;
  const fractional = String(unsigned % 10_000n)
    .padStart(4, '0')
    .replace(/0+$/, '');
  return fractional === '' ? `${sign}${integer}` : `${sign}${integer}.${fractional}`;
};

/**
 * Formats bytes using Python's deterministic `bytes` literal spelling.
 *
 * @param {Buffer} buffer - Arbitrary binary payload.
 * @returns {string} Escaped ASCII literal with a collision-safe quote character.
 */
export const dbfBytesLiteral = (buffer: Buffer): string => {
  const quote = buffer.includes(0x27) && !buffer.includes(0x22) ? '"' : "'";
  const body = [...buffer].map((byte) => formatDbfByte(byte, quote)).join('');
  return `b${quote}${body}${quote}`;
};

const formatDbfByte = (byte: number, quote: string): string => {
  if (byte === 0x5c) return '\\\\';
  if (byte === 0x09) return '\\t';
  if (byte === 0x0a) return '\\n';
  if (byte === 0x0d) return '\\r';
  if (byte === quote.charCodeAt(0)) return `\\${quote}`;
  if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
  return `\\x${byte.toString(16).padStart(2, '0')}`;
};

const validDbfDate = (year: number, month: number, day: number): boolean => {
  if (year === 0 || month < 1 || month > 12 || day < 1) return false;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
};
