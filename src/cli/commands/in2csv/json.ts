import { normalizeTypedHeaders } from '@cli/commands/helpers';
import { finalizeIn2csv, in2csvInferenceOptions } from '@cli/commands/in2csv/dispatch';
import { requireTextColumns, resolveTextColumns } from '@cli/text-columns';
import type { In2csvArgs } from '@csv-types/in2csv';
import { isJsonNumber, isJsonObject, jsonEntries, type JsonNumber } from '@helpers/json-values';
import { isNullLike } from '@helpers/nulls';
import { toolWarning } from '@helpers/warnings';
import {
  formatTypedCsvCell,
  parseDateTimeWithFormat,
  parseDateWithFormat,
  parseTimeDeltaMicroseconds,
  parseTypedNumber,
  stripWhitespace,
  type TypedColumnType,
} from '@services/inference/typed';

type JsonCell =
  | JsonNumber
  | string
  | number
  | bigint
  | boolean
  | symbol
  | ((...args: never[]) => unknown)
  | null
  | undefined;

/**
 * Flattens JSON records, infers column types, and emits a rectangular CSV table.
 *
 * Nested paths use slash-separated headers and preserve first-seen column order.
 *
 * @param {unknown} value - Parsed JSON root or record array.
 * @param {In2csvArgs} args - Inference and output options.
 * @param {string} cwd - Working directory embedded in warnings.
 * @returns {{ stdout: string; stderr: string }} Serialized CSV and compatibility warnings.
 */
export const jsonRowsToCsv = (
  value: unknown,
  args: In2csvArgs,
  cwd: string,
): { stdout: string; stderr: string } => {
  const rows = Array.isArray(value) ? value : [value];
  const objects = rows.map(flattenJsonRow);
  const rawHeaders = [...new Set(objects.flatMap((object) => [...object.keys()]))];
  const rawRows = objects.map((object) => rawHeaders.map((header) => object.get(header) ?? null));
  requireTextColumns(args, [rawHeaders]);
  const textColumns = resolveTextColumns(args, rawHeaders);
  const columnTypes = args.noInference
    ? rawHeaders.map((): TypedColumnType => 'text')
    : inferJsonColumnTypes(rawRows, rawHeaders.length, args);
  const formattedRows = rawRows.map((row) =>
    columnTypes.map((columnType, index) =>
      textColumns.has(index)
        ? sourceJsonText(row[index] ?? null)
        : formatJsonCell(row[index] ?? null, columnType, args),
    ),
  );
  const normalized = normalizeTypedHeaders(rawHeaders, cwd);
  return {
    stdout: finalizeIn2csv([normalized.headers, ...formattedRows], args),
    stderr:
      rawHeaders.length === 0 && rows.length > 0 ? emptyJsonObjectWarning() : normalized.stderr,
  };
};

const emptyJsonObjectWarning = (): string =>
  toolWarning('the JSON records have no keys, so the output has no columns.');

const flattenJsonRow = (value: unknown): Map<string, JsonCell> => {
  const output = new Map<string, JsonCell>();
  flattenJsonValue('', value, output);
  return output;
};

const flattenJsonValue = (path: string, value: unknown, output: Map<string, JsonCell>): void => {
  if (isJsonNumber(value)) {
    output.set(path, value);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((child, index) => {
      flattenJsonValue(joinJsonPath(path, String(index)), child, output);
    });
    return;
  }
  if (isJsonObject(value)) {
    for (const [key, child] of jsonEntries(value)) {
      flattenJsonValue(joinJsonPath(path, key), child, output);
    }
    return;
  }
  output.set(path, value as JsonCell);
};

const joinJsonPath = (path: string, key: string): string => {
  return path === '' ? key : `${path}/${key}`;
};

const inferJsonColumnTypes = (
  rows: readonly (readonly JsonCell[])[],
  columnCount: number,
  args: In2csvArgs,
): TypedColumnType[] => {
  const candidates = jsonInferenceCandidates(args);
  return Array.from(
    { length: columnCount },
    (_value, index) =>
      candidates.find((candidate) =>
        rows.every((row) => jsonValueAccepts(row[index] ?? null, candidate, args)),
      ) ?? 'text',
  );
};

const jsonInferenceCandidates = (args: In2csvArgs): TypedColumnType[] => {
  if (args.datetimeFormat) {
    return ['boolean', 'timedelta', 'date', 'datetime', 'number', 'text'];
  }
  if (args.dateFormat) {
    return ['boolean', 'timedelta', 'date', 'number', 'datetime', 'text'];
  }
  return ['boolean', 'number', 'timedelta', 'date', 'datetime', 'text'];
};

const jsonValueAccepts = (
  value: JsonCell,
  columnType: TypedColumnType,
  args: In2csvArgs,
): boolean => {
  if (jsonInferenceNull(value, args)) return true;
  if (typeof value === 'string') {
    return jsonStringAccepts(value, columnType, args);
  }
  if (columnType === 'boolean') {
    return (
      typeof value === 'boolean' || (isJsonNumber(value) && jsonNumberBoolean(value) !== undefined)
    );
  }
  if (columnType === 'number') {
    return typeof value === 'boolean' || typeof value === 'number' || isJsonNumber(value);
  }
  return columnType === 'text';
};

const jsonInferenceNull = (value: JsonCell, args: In2csvArgs): boolean => {
  if (value === null || value === undefined) return true;
  return typeof value === 'string' && isNullLike(value, in2csvInferenceOptions(args));
};

const jsonStringAccepts = (
  value: string,
  columnType: TypedColumnType,
  args: In2csvArgs,
): boolean => {
  if (columnType === 'boolean') return isJsonBooleanText(value);
  if (columnType === 'number') {
    return parseTypedNumber(value, in2csvInferenceOptions(args)) !== undefined;
  }
  if (columnType === 'timedelta') return parseTimeDeltaMicroseconds(value) !== undefined;
  if (columnType === 'date') {
    return parseDateWithFormat(stripWhitespace(value), args.dateFormat) !== undefined;
  }
  if (columnType === 'datetime') {
    return parseDateTimeWithFormat(stripWhitespace(value), args.datetimeFormat) !== undefined;
  }
  return true;
};

const isJsonBooleanText = (value: string): boolean => {
  return /^(?:true|false|t|f|yes|no|y|n|1|0)$/i.test(stripWhitespace(value.replaceAll(',', '')));
};

const sourceJsonText = (value: JsonCell): string => {
  if (value === null || value === undefined) return '';
  return isJsonNumber(value) ? value.__jsonNumber : String(value);
};

const formatJsonCell = (value: JsonCell, columnType: TypedColumnType, args: In2csvArgs): string => {
  const options = in2csvInferenceOptions(args);
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return formatTypedCsvCell(value, columnType, options);
  }
  if (typeof value === 'boolean') {
    return formatJsonBooleanCell(value, columnType);
  }
  if (isJsonNumber(value)) {
    if (columnType === 'boolean') return jsonNumberBoolean(value) ? 'True' : 'False';
    return jsonTypedNumberText(value);
  }
  if (typeof value === 'number') {
    if (columnType === 'text') return floatString(value);
    return floatText(value);
  }
  if (typeof value === 'bigint' || typeof value === 'symbol') return value.toString();
  return Function.prototype.toString.call(value);
};

const formatJsonBooleanCell = (value: boolean, columnType: TypedColumnType): string => {
  if (columnType === 'boolean' || columnType === 'text') return value ? 'True' : 'False';
  return value ? '1' : '0';
};

const jsonNumberBoolean = (value: JsonNumber): boolean | undefined => {
  const parsed = parseJsonDecimal(value.__jsonNumber);
  if (parsed.digits === '0') return false;
  if (parsed.sign === '-') return undefined;
  const trailingZeroes = /0+$/.exec(parsed.digits)?.[0].length ?? 0;
  const significant =
    trailingZeroes === 0 ? parsed.digits : parsed.digits.slice(0, -trailingZeroes);
  return significant === '1' && parsed.exponent + BigInt(trailingZeroes) === 0n ? true : undefined;
};

const jsonTypedNumberText = (value: JsonNumber): string => {
  return /[.eE]/.test(value.__jsonNumber)
    ? decimalText(value.__jsonNumber)
    : value.__jsonNumber === '-0'
      ? '0'
      : value.__jsonNumber;
};

type ParsedJsonDecimal = {
  sign: '' | '-';
  digits: string;
  exponent: bigint;
};

const parseJsonDecimal = (value: string): ParsedJsonDecimal => {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value) as RegExpExecArray;
  const fractional = match[3] ?? '';
  return {
    sign: match[1] === '-' ? '-' : '',
    digits: `${match[2]}${fractional}`.replace(/^0+/, '') || '0',
    exponent: BigInt(match[4] ?? '0') - BigInt(fractional.length),
  };
};

const decimalText = (value: string): string => {
  const parsed = parseJsonDecimal(value);
  const adjustedExponent = parsed.exponent + BigInt(parsed.digits.length - 1);
  if (parsed.exponent > 0n || adjustedExponent < -6n) {
    const coefficient =
      parsed.digits.length === 1 ? parsed.digits : `${parsed.digits[0]}.${parsed.digits.slice(1)}`;
    return `${parsed.sign}${coefficient}E${adjustedExponent >= 0n ? '+' : ''}${adjustedExponent}`;
  }
  const decimalIndex = BigInt(parsed.digits.length) + parsed.exponent;
  if (decimalIndex <= 0n) {
    return `${parsed.sign}0.${'0'.repeat(Number(-decimalIndex))}${parsed.digits}`;
  }
  if (decimalIndex < BigInt(parsed.digits.length)) {
    const index = Number(decimalIndex);
    return `${parsed.sign}${parsed.digits.slice(0, index)}.${parsed.digits.slice(index)}`;
  }
  return `${parsed.sign}${parsed.digits}${'0'.repeat(Number(decimalIndex) - parsed.digits.length)}`;
};

const floatText = (value: number): string => {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return 'Infinity';
  if (value === -Infinity) return '-Infinity';
  return String(value);
};

const floatString = (value: number): string => {
  if (Number.isNaN(value)) return 'nan';
  if (value === Infinity) return 'inf';
  if (value === -Infinity) return '-inf';
  return String(value);
};

/**
 * Maps JavaScript values to Python-style type names for diagnostics.
 *
 * @param {unknown} value - Value whose compatibility name is needed.
 * @returns {string} Python-style type label.
 */
export const jsonTypeName = (value: unknown): string => {
  if (value === null) {
    return 'NoneType';
  }
  if (typeof value === 'boolean') {
    return 'bool';
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? 'int' : 'float';
  }
  if (isJsonNumber(value)) {
    return /[.eE]/.test(value.__jsonNumber) ? 'float' : 'int';
  }
  return typeof value;
};
