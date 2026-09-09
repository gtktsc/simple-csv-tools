import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type {
  InputSchema,
  InputSchemaColumn,
  InputSchemaType,
  ResolvedInputSchema,
  SchemaIssue,
  SchemaRecordResult,
} from '@csv-types/schema';
import { isNullLike, type NullOptions } from '@helpers/nulls';
import {
  formatTypedCsvCell,
  parseTypedBoolean,
  parseTypedNumber,
  type TypedOptions,
} from '@services/inference/typed';
import { parseSchemaDecimal } from '@services/schema/decimal';
import {
  formatSchemaDateValue,
  validateSchemaDateFormat,
} from '@services/schema/input-schema-date';

export type {
  InputSchema,
  InputSchemaColumn,
  InputSchemaType,
  ResolvedInputSchema,
  SchemaIssue,
  SchemaRecordResult,
} from '@csv-types/schema';

const SCHEMA_TYPES = new Set<InputSchemaType>([
  'text',
  'integer',
  'number',
  'boolean',
  'date',
  'datetime',
  'decimal',
]);
const INTEGER_MIN = -(2n ** 63n);
const INTEGER_MAX = 2n ** 63n - 1n;

/**
 * Loads and validates an input schema JSON file relative to a working directory.
 *
 * @param {string} path - User-provided schema path.
 * @param {string} cwd - Base directory used to resolve a relative path.
 * @returns {Promise<InputSchema>} Validated column definitions in source order.
 * @throws {Error} When the file is unreadable, JSON is invalid, or schema rules fail.
 */
export const loadInputSchema = async (path: string, cwd: string): Promise<InputSchema> => {
  let source: string;
  try {
    source = await readFile(resolve(cwd, path), 'utf8');
  } catch (error) {
    throw new Error(`cannot read schema: ${path}`, { cause: error });
  }
  try {
    return parseInputSchema(JSON.parse(source));
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`invalid schema JSON: ${error.message}`, { cause: error });
    }
    throw error;
  }
};

/**
 * Validates an unknown JSON value as a named-column input schema.
 *
 * @param {unknown} value - Parsed JSON candidate.
 * @returns {InputSchema} Validated column definitions in insertion order.
 * @throws {Error} When structure, types, formats, or type-specific properties are invalid.
 */
export const parseInputSchema = (value: unknown): InputSchema => {
  if (!isObject(value)) throw new Error('schema must be a JSON object keyed by column name');
  const schema = new Map<string, InputSchemaColumn>();
  for (const [name, definition] of Object.entries(value)) {
    schema.set(name, parseInputSchemaColumn(name, definition));
  }
  return schema;
};

const parseInputSchemaColumn = (name: string, value: unknown): InputSchemaColumn => {
  if (name === '') throw new Error('schema column name must not be empty');
  if (!isObject(value)) throw new Error(`schema column ${name} must be an object`);
  const type = inputSchemaType(name, value.type);
  const required = value.required ?? false;
  if (typeof required !== 'boolean') {
    throw new Error(`schema column ${name} required must be boolean`);
  }
  const allowed = new Set(['type', 'required']);
  const format = inputSchemaFormat(name, type, value, allowed);
  const scale = inputSchemaScale(name, type, value, allowed);
  const unknown = Object.keys(value).find((key) => !allowed.has(key));
  if (unknown) throw new Error(`schema column ${name} does not allow property ${unknown}`);
  return { type, required, format, scale };
};

const inputSchemaType = (name: string, value: unknown): InputSchemaType => {
  if (typeof value !== 'string' || !SCHEMA_TYPES.has(value as InputSchemaType)) {
    throw new Error(`schema column ${name} has unsupported type: ${String(value)}`);
  }
  return value as InputSchemaType;
};

const inputSchemaFormat = (
  name: string,
  type: InputSchemaType,
  definition: Record<string, unknown>,
  allowed: Set<string>,
): string | undefined => {
  if (type !== 'date' && type !== 'datetime') return undefined;
  allowed.add('format');
  if (typeof definition.format !== 'string' || definition.format === '') {
    throw new Error(`schema ${type} column ${name} requires format`);
  }
  validateSchemaDateFormat(definition.format, type === 'datetime');
  return definition.format;
};

const inputSchemaScale = (
  name: string,
  type: InputSchemaType,
  definition: Record<string, unknown>,
  allowed: Set<string>,
): number | undefined => {
  if (type !== 'decimal') return undefined;
  allowed.add('scale');
  const scale = definition.scale;
  if (typeof scale !== 'number' || !Number.isInteger(scale) || scale < 0 || scale > 38) {
    throw new Error(`schema decimal column ${name} scale must be an integer in 0..38`);
  }
  return scale;
};

/**
 * Orders metadata before source columns, then appends schema-only columns.
 * Uses inferred types as fallbacks; strict mode requires a definition for every logical column.
 *
 * @param {object} options - Header groups, optional schema, inference, and strictness policy.
 * @param {InputSchema} [options.schema] - Explicit definitions keyed by column name.
 * @param {readonly string[]} options.metadataHeaders - Columns prepended by metadata sources.
 * @param {readonly string[]} options.sourceHeaders - Columns read from the CSV source.
 * @param {boolean} [options.strict] - Whether every logical column needs an explicit definition.
 * @param {ReadonlyMap<string, InputSchemaType>} [options.inferredTypes] - Fallback inferred types.
 * @returns {ResolvedInputSchema} Ordered headers paired with their effective definitions.
 * @throws {Error} When metadata collides, a required column is absent, or strictness fails.
 */
export const resolveInputSchema = (options: {
  readonly schema?: InputSchema;
  readonly metadataHeaders: readonly string[];
  readonly sourceHeaders: readonly string[];
  readonly strict?: boolean;
  readonly inferredTypes?: ReadonlyMap<string, InputSchemaType>;
}): ResolvedInputSchema => {
  const sourceSet = new Set(options.sourceHeaders);
  for (const metadata of options.metadataHeaders) {
    if (sourceSet.has(metadata))
      throw new Error(`metadata column collides with source column: ${metadata}`);
  }
  const logicalHeaders = [...options.metadataHeaders, ...options.sourceHeaders];
  const logicalSet = new Set(logicalHeaders);
  for (const [name, column] of options.schema ?? []) {
    if (column.required && !logicalSet.has(name)) {
      throw new Error(`required column is missing after metadata: ${name}`);
    }
  }
  if (options.strict) {
    for (const header of logicalHeaders) {
      if (!options.schema?.has(header))
        throw new Error(`column is not described by schema: ${header}`);
    }
  }

  const headers = [...logicalHeaders];
  for (const name of options.schema?.keys() ?? []) {
    if (!logicalSet.has(name)) headers.push(name);
  }
  const columns = headers.map(
    (name): InputSchemaColumn =>
      options.schema?.get(name) ?? {
        type: options.inferredTypes?.get(name) ?? 'text',
        required: false,
      },
  );
  return { headers, columns };
};

/**
 * Validates and normalizes every column in a named record.
 * Replaces invalid values with empty fields and returns all issues in order.
 *
 * @param {Readonly<Record<string, string>>} record - Source values keyed by header.
 * @param {ResolvedInputSchema} schema - Ordered effective schema.
 * @param {TypedOptions & NullOptions} options - Locale and null-token rules.
 * @returns {SchemaRecordResult} Normalized values and per-column validation issues.
 */
export const validateSchemaRecord = (
  record: Readonly<Record<string, string>>,
  schema: ResolvedInputSchema,
  options: TypedOptions & NullOptions = {},
): SchemaRecordResult => {
  const values: string[] = [];
  const issues: SchemaIssue[] = [];
  for (const [index, column] of schema.columns.entries()) {
    const name = schema.headers[index];
    const value = record[name] ?? '';
    try {
      values.push(normalizeSchemaCell(value, column, options));
    } catch (error) {
      values.push('');
      issues.push({
        column: name,
        value,
        code: `invalid_${column.type}`,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return { values, issues };
};

const normalizeSchemaCell = (
  value: string,
  column: InputSchemaColumn,
  options: TypedOptions & NullOptions,
): string => {
  if (column.type === 'text') return value;
  if (isNullLike(value, options)) return '';
  if (column.type === 'integer') {
    const normalized = value.trim();
    if (!/^[+-]?\d+$/.test(normalized)) throw new Error('invalid signed 64-bit integer');
    const integer = BigInt(normalized);
    if (integer < INTEGER_MIN || integer > INTEGER_MAX)
      throw new Error('signed 64-bit integer out of range');
    return integer.toString();
  }
  if (column.type === 'boolean') {
    const boolean = parseTypedBoolean(value, options);
    if (boolean === undefined) throw new Error('invalid boolean token');
    return boolean === null ? '' : boolean ? 'True' : 'False';
  }
  if (column.type === 'number') {
    if (parseTypedNumber(value, options) === undefined) throw new Error('invalid number token');
    return formatTypedCsvCell(value, 'number', options);
  }
  if (column.type === 'decimal') {
    return parseSchemaDecimal(value, { locale: options.locale, scale: column.scale }).canonical;
  }
  if (column.format === undefined) throw new Error(`${column.type} schema format is missing`);
  return formatSchemaDateValue(value, column.format, column.type === 'datetime');
};
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
