import { commonInferenceOptions } from '@cli/options';
import { isNullLike } from '@helpers/nulls';
import {
  normalizeTypedNumberText,
  parseTypedNumber,
  type TypedColumnType,
} from '@services/inference/typed';
import { rawCsvNumber } from '@services/parsing/csv';

import { parseCsvformatArgs } from './arguments.js';

type CsvformatArgs = Awaited<ReturnType<typeof parseCsvformatArgs>>;

/**
 * Normalizes row width and infers column categories for nonnumeric quoting.
 *
 * @param {readonly string[]} headers - Effective source headers.
 * @param {readonly string[][]} rows - Data rows to normalize without mutation.
 * @param {CsvformatArgs} args - Inference and header-output options.
 * @returns {{ rows: string[][]; columnTypes: TypedColumnType[] }} Output rows and categories.
 * @throws {Error} When a data row is wider than the header.
 */
export const quoteNonnumericCsvformatRows = (
  headers: readonly string[],
  rows: readonly string[][],
  args: CsvformatArgs,
): { rows: string[][]; columnTypes: TypedColumnType[] } => {
  const width = headers.length;
  const normalizedRows = rows.map((row, index) => normalizeRow(row, width, index));
  return {
    rows: args.skipHeader ? normalizedRows : [[...headers], ...normalizedRows],
    columnTypes: columnTypes(normalizedRows, width, args),
  };
};

const columnTypes = (
  rows: readonly string[][],
  width: number,
  args: CsvformatArgs,
): TypedColumnType[] => {
  const options = commonInferenceOptions(args);
  return Array.from({ length: width }, (_, column) => {
    const values = rows.map((row) => row[column]).filter((value) => !isNullLike(value, options));
    return values.length > 0 &&
      values.every((value) => parseTypedNumber(value, options) !== undefined)
      ? 'number'
      : 'text';
  });
};

const normalizeRow = (row: readonly string[], width: number, index: number): string[] => {
  if (row.length > width) {
    throw new Error(
      `ValueError: Row ${index} has ${row.length} values, but Table only has ${width} columns.`,
    );
  }
  return row.length === width
    ? [...row]
    : [...row, ...Array.from({ length: width - row.length }, () => '')];
};

/**
 * Marks inferred numeric fields so the writer applies `QUOTE_NONNUMERIC` correctly.
 *
 * @param {readonly string[][]} rows - Header-first or data-only normalized rows.
 * @param {readonly TypedColumnType[]} types - Inferred source column categories.
 * @param {CsvformatArgs} args - Header, line-number, locale, and null rules.
 * @returns {unknown[][]} Writer values preserving exact numeric spelling.
 */
export const quoteNonnumericOutputRows = (
  rows: readonly string[][],
  types: readonly TypedColumnType[],
  args: CsvformatArgs,
): unknown[][] => {
  const outputTypes = args.linenumbers ? ['number' as const, ...types] : types;
  return rows.map((row, index) =>
    args.skipHeader || index > 0
      ? row.map((value, column) => quoteValue(value, outputTypes[column], args))
      : row,
  );
};

const quoteValue = (value: string, type: TypedColumnType, args: CsvformatArgs): unknown => {
  if (isNullLike(value, commonInferenceOptions(args))) return '';
  if (type !== 'number') return value;
  const number = parseTypedNumber(value, commonInferenceOptions(args)) as number;
  return rawCsvNumber(canonicalDecimalText(value, args.locale) ?? String(number));
};

const canonicalDecimalText = (value: string, locale: string | undefined): string | undefined => {
  const normalized = normalizeTypedNumberText(value, locale);
  const match = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/.exec(normalized);
  if (!match) return undefined;
  const sign = match[1] === '-' ? '-' : '';
  const fractional = match[3] ?? match[4] ?? '';
  const digits = `${match[2] ?? '0'}${fractional}`.replace(/^0+(?=\d)/, '');
  const exponent = BigInt(match[5] ?? '0') - BigInt(fractional.length);
  const adjustedExponent = exponent + BigInt(digits.length - 1);
  if (exponent > 0n || adjustedExponent < -6n) {
    const coefficient = digits.length === 1 ? digits : `${digits[0]}.${digits.slice(1)}`;
    return `${sign}${coefficient}E${adjustedExponent >= 0n ? '+' : ''}${adjustedExponent}`;
  }
  const decimalIndex = digits.length + Number(exponent);
  if (decimalIndex <= 0) return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`;
  if (decimalIndex < digits.length)
    return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
  return `${sign}${digits}${'0'.repeat(decimalIndex - digits.length)}`;
};

/**
 * Prepends csvformat line numbers while preserving header placement.
 *
 * @param {readonly string[][]} rows - Header-first output rows.
 * @param {boolean} enabled - Whether line numbering is requested.
 * @param {boolean} hasHeader - Whether the first row is a header.
 * @returns {string[][]} Newly allocated rows with or without the leading column.
 */
export const applyCsvformatLineNumbers = (
  rows: readonly string[][],
  enabled: boolean,
  hasHeader: boolean,
): string[][] => {
  if (!enabled || rows.length === 0) return rows.map((row) => [...row]);
  if (!hasHeader) return rows.map((row, index) => [String(index + 1), ...row]);
  const [first, ...rest] = rows;
  return [['line_number', ...first], ...rest.map((row, index) => [String(index + 1), ...row])];
};
