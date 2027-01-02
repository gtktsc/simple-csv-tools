import { type SqliteCell } from '@adapters/sql/sqlite';
import { CliError } from '@cli/errors';
import type {
  OpenWorkflowInput,
  SqliteBindValue,
  SqliteDatabaseCompat,
  WorkflowCompletion,
} from '@csv-types/csvsql-script';
import type { TypedOptions } from '@csv-types/inference';
import { isNullLike } from '@helpers/nulls';
import { formatNumericFloat } from '@services/inference/number-format';
import { int64Text } from '@services/inference/whole-numbers';
import { valueAt } from '@services/parsing/csv';
import { type CsvStreamRecord } from '@services/parsing/csv-stream';
import { decimalRound, decimalSum } from '@services/schema/decimal';
import { type InputSchemaColumn, type SchemaIssue } from '@services/schema/input-schema';

/**
 * Replays a buffered first row before continuing a workflow input iterator.
 *
 * @param {OpenWorkflowInput} input - Open source and optional buffered row.
 * @returns {AsyncIterable<CsvStreamRecord>} Every data record exactly once.
 */
export async function* workflowInputRows(input: OpenWorkflowInput): AsyncIterable<CsvStreamRecord> {
  try {
    if (input.firstData) yield input.firstData;
    for (;;) {
      const next = await input.iterator.next();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await input.iterator.return?.().catch(() => undefined);
  }
}

/**
 * Aligns source values and manifest metadata to unified workflow headers.
 *
 * @param {OpenWorkflowInput} input - Source headers and metadata.
 * @param {readonly string[]} row - Physical source values.
 * @param {readonly string[]} metadataHeaders - Metadata columns in logical order.
 * @param {readonly string[]} sourceHeaders - Unified source columns in logical order.
 * @returns {Record<string, string>} Logical record ready for schema validation.
 */
export const logicalWorkflowRecord = (
  input: OpenWorkflowInput,
  row: readonly string[],
  metadataHeaders: readonly string[],
  sourceHeaders: readonly string[],
): Record<string, string> =>
  Object.fromEntries([
    ...metadataHeaders.map((header) => [header, input.metadata[header] ?? ''] as const),
    ...sourceHeaders.map(
      (header) => [header, valueAt(row, input.headers.lastIndexOf(header))] as const,
    ),
  ]);

/**
 * Reports values that extend beyond a workflow source's declared headers.
 *
 * @param {readonly string[]} row - Physical source row.
 * @param {readonly string[]} headers - Physical source headers.
 * @returns {SchemaIssue[]} Record-level shape issues.
 */
export const workflowRowShapeIssues = (
  row: readonly string[],
  headers: readonly string[],
): SchemaIssue[] =>
  row.length > headers.length
    ? [
        {
          column: '<record>',
          value: row.slice(headers.length).join(','),
          code: 'extra_columns',
          message: 'record contains fields outside the source header',
        },
      ]
    : [];

/**
 * Reports a date or datetime column typed by inference, which supplies no schema format.
 *
 * @param {InputSchemaColumn} column - Resolved column contract.
 * @returns {boolean} Whether the column is temporal and has no format.
 */
export const isUnformattedTemporalColumn = (column: InputSchemaColumn): boolean =>
  (column.type === 'date' || column.type === 'datetime') && column.format === undefined;

/**
 * Normalizes an inferred date, datetime, or integer the way the buffered query path stores it.
 *
 * @param {string} value - Source field text.
 * @param {InputSchemaColumn} column - Inferred column.
 * @param {TypedOptions} options - Null-token and locale rules.
 * @returns {string} Integer digits, text with a space-separated datetime, or empty for a null token.
 */
export const inferredCellText = (
  value: string,
  column: InputSchemaColumn,
  options: TypedOptions,
): string => {
  if (isNullLike(value, options)) return '';
  if (column.type === 'integer') return int64Text(value, options) ?? value;
  return column.type === 'datetime' ? value.replace('T', ' ') : value;
};

/**
 * Converts a validated schema value to its native SQLite binding.
 *
 * @param {string} value - Canonical validated value.
 * @param {InputSchemaColumn} column - Resolved column contract.
 * @param {boolean} present - Whether the source physically supplied the column.
 * @returns {SqliteBindValue} Native binding or null for absent values.
 */
export const workflowBindValue = (
  value: string,
  column: InputSchemaColumn,
  present: boolean,
): SqliteBindValue => {
  if (!present) return null;
  if (column.type !== 'text' && value === '') return null;
  if (column.type === 'integer') return BigInt(value);
  if (column.type === 'number') return Number(value);
  if (column.type === 'boolean') return value === 'True' ? 1 : 0;
  return value;
};

/**
 * Maps schema primitives to SQLite storage affinities.
 *
 * @param {InputSchemaColumn} column - Resolved column contract.
 * @returns {string} SQLite type declaration.
 */
export const workflowSqliteType = (column: InputSchemaColumn): string => {
  if (column.type === 'integer' || column.type === 'boolean') return 'INTEGER';
  if (column.type === 'number') return 'REAL';
  return 'TEXT';
};

/**
 * Registers exact decimal aggregation and rounding functions on a workflow database.
 *
 * @param {SqliteDatabaseCompat} database - Open SQLite database.
 * @returns {void}
 */
export const registerDecimalFunctions = (database: SqliteDatabaseCompat): void => {
  database.aggregate('DECIMAL_SUM', {
    start: null,
    useBigIntArguments: true,
    step: (accumulator, value) => decimalSum([accumulator, value]),
  });
  database.function(
    'DECIMAL_ROUND',
    { deterministic: true, useBigIntArguments: true },
    (value, scale) => decimalRound(value, Number(scale)),
  );
};

/**
 * Converts a SQLite result value to stable CSV field text.
 *
 * @param {SqliteCell} value - Native query result value.
 * @returns {string} CSV-ready field text.
 */
export const formatWorkflowCell = (value: SqliteCell): string => {
  if (value === null) return '';
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  if (typeof value === 'number') return formatNumericFloat(value);
  return String(value);
};

/**
 * Escapes an arbitrary identifier using SQLite double-quote rules.
 *
 * @param {string} value - Raw identifier.
 * @returns {string} Safely quoted identifier.
 */
export const quoteIdentifier = (value: string): string => `"${value.replaceAll('"', '""')}"`;

/**
 * Generates spreadsheet-style default headers for a headerless source.
 *
 * @param {number} count - Number of headers required.
 * @returns {string[]} Lowercase base-26 names from a onward.
 */
export const defaultHeaders = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => {
    let value = index;
    let name = '';
    do {
      name = String.fromCharCode(97 + (value % 26)) + name;
      value = Math.floor(value / 26) - 1;
    } while (value >= 0);
    return name;
  });

/**
 * Emits workflow errors, manifest fallback, and deterministic record counters.
 *
 * @param {Promise<WorkflowCompletion>} completion - Final workflow outcome.
 * @returns {AsyncIterable<string>} Ordered diagnostic chunks.
 */
export async function* scriptWorkflowErrors(
  completion: Promise<WorkflowCompletion>,
): AsyncIterable<string> {
  const result = await completion;
  if (result.error) yield `${result.error}\n`;
  if (result.manifestFallback) yield result.manifestFallback;
  if (result.reportRecords !== false) {
    yield `records: read=${result.counters.read} accepted=${result.counters.accepted} rejected=${result.counters.rejected}\n`;
  }
}

/**
 * Creates an externally resolvable promise for coordinating stream channels.
 *
 * @returns {{ promise: Promise<T>; resolve: (value: T) => void }} Promise and single resolver.
 */
export const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolvePromise!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
};

/**
 * Enforces a required workflow option after staged argument parsing.
 *
 * @param {string | undefined} value - Parsed option value.
 * @param {string} option - Option name used in errors.
 * @returns {string} Present value.
 */
export const requiredWorkflowValue = (value: string | undefined, option: string): string => {
  if (value === undefined) throw new CliError(`${option} is required`);
  return value;
};
