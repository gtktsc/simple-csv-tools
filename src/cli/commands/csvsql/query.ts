import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import { commonInferenceOptions, commonNullOptions } from '@cli/options';
import { columnOptions } from '@cli/text-columns';
import type { QueryTable, SqlColumnType } from '@csv-types/csvsql';
import { isNullLike } from '@helpers/nulls';
import { parseTypedBoolean } from '@services/inference/typed';
import { inferTypedLikeValue } from '@services/inference/value-inference';
import { type CsvTable, stringifyCsv, valueAt } from '@services/parsing/csv';

/**
 * Executes the final query against materialized tables using the local fallback evaluator.
 *
 * @param {QueryTable[]} tables - Materialized input tables.
 * @param {CsvsqlArgs} args - Query, delimiter, and output options.
 * @param {string} cwd - Base directory for query-file lookup.
 * @returns {string} CSV-serialized final result set.
 */
export const executeCsvsqlQueries = (
  tables: QueryTable[],
  args: CsvsqlArgs,
  cwd: string,
): string => {
  const queries = readCsvsqlQueries(args, cwd);
  const lastQuery = queries.at(-1) ?? '';
  const result = executeSelect(lastQuery, tables, args);
  return `${args.addBom ? '\uFEFF' : ''}${stringifyCsv([result.headers, ...result.rows])}`;
};

/**
 * Resolves inline or file-backed query arguments and splits configured delimiters.
 *
 * @param {CsvsqlArgs} args - Query and delimiter options.
 * @param {string} cwd - Base directory for relative query files.
 * @returns {string[]} Non-empty statements in execution order.
 */
export const readCsvsqlQueries = (args: CsvsqlArgs, cwd: string): string[] => {
  return (Array.isArray(args.query) ? args.query : [args.query])
    .filter((query): query is string => Boolean(query))
    .map((query) => readQueryArgument(query, cwd))
    .flatMap((query) => query.split(args.sqlDelimiter))
    .map((query) => query.trim())
    .filter(Boolean);
};

const readQueryArgument = (query: string, cwd: string): string => {
  const path = isAbsolute(query) ? query : resolve(cwd, query);
  return existsSync(path) ? readFileSync(path, 'utf8') : query;
};

const executeSelect = (query: string, tables: QueryTable[], args: CsvsqlArgs): CsvTable => {
  const match = /^select\s+(.+?)\s+from\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+where\s+(.+))?$/i.exec(
    query,
  );
  if (!match) {
    return executeLiteralSelect(query);
  }

  const [, columnExpression = '', tableName = '', whereExpression] = match;
  const queryTable = tables.find((table) => table.name === tableName) ?? tables[0];
  if (!queryTable) {
    return { headers: [], rows: [] };
  }

  const filteredRows = whereExpression
    ? queryTable.table.rows.filter((row) => matchesWhere(row, queryTable, whereExpression, args))
    : queryTable.table.rows;
  const countMatch = /^count\(\*\)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/i.exec(
    columnExpression.trim(),
  );
  if (countMatch) {
    return {
      headers: [countMatch[1] ?? 'count_1'],
      rows: [[String(filteredRows.length)]],
    };
  }

  const selectedIndexes =
    columnExpression.trim() === '*'
      ? queryTable.table.headers.map((_, index) => index)
      : columnExpression
          .split(',')
          .map((column) => queryTable.table.headers.indexOf(column.trim()));
  const headers = selectedIndexes.map((index) => queryTable.table.headers[index] ?? '');
  const rows = filteredRows.map((row) =>
    selectedIndexes.map((index) =>
      formatSqlQueryCell(
        valueAt(row, index),
        queryTable.columnTypes[index],
        columnOptions(args, queryTable.textColumns, index),
        !(index in row),
      ),
    ),
  );

  return { headers, rows };
};

const executeLiteralSelect = (query: string): CsvTable => {
  const match = /^select\s+(.+?)(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?$/i.exec(query);
  if (!match) {
    return { headers: [], rows: [] };
  }
  const [, rawValue = '', alias] = match;
  const header = alias ?? rawValue;
  return { headers: [header], rows: [[rawValue.replace(/^['"]|['"]$/g, '')]] };
};

const matchesWhere = (
  row: string[],
  table: QueryTable,
  whereExpression: string,
  args: CsvsqlArgs,
): boolean => {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/i.exec(whereExpression.trim());
  if (!match) {
    return true;
  }
  const [, column = '', rawExpected = ''] = match;
  const index = table.table.headers.indexOf(column);
  const actual = sqlComparable(
    valueAt(row, index),
    table.columnTypes[index],
    columnOptions(args, table.textColumns, index),
    !(index in row),
  );
  const expected = parseSqlLiteral(rawExpected);
  return actual === expected;
};

const parseSqlLiteral = (value: string): string | number | boolean | null => {
  const trimmed = value.trim().replace(/;$/, '');
  if (/^null$/i.test(trimmed)) {
    return null;
  }
  if (/^(true|false)$/i.test(trimmed)) {
    return trimmed.toLowerCase() === 'true';
  }
  if (/^'.*'$/.test(trimmed) || /^".*"$/.test(trimmed)) {
    return trimmed.slice(1, -1);
  }
  const numberValue = Number(trimmed);
  return Number.isFinite(numberValue) ? numberValue : trimmed;
};

const sqlComparable = (
  value: string,
  type: SqlColumnType,
  args: CsvsqlArgs,
  missing = false,
): string | number | bigint | boolean | null => {
  if (missing) {
    return null;
  }

  const nullOptions = commonNullOptions(args);
  const booleanValue = type === 'boolean' ? parseTypedBoolean(value, nullOptions) : undefined;
  if (booleanValue === null) {
    return null;
  }
  const inferred = inferTypedLikeValue(value, commonInferenceOptions(args));
  if (inferred === null) {
    return null;
  }
  if (type === 'number') {
    return Number(value);
  }
  if (type === 'integer') {
    return BigInt(value);
  }
  if (type === 'decimal') {
    return value;
  }
  if (type === 'boolean') {
    return booleanValue === true;
  }
  return String(inferred);
};

const formatSqlQueryCell = (
  value: string,
  type: SqlColumnType,
  args: CsvsqlArgs,
  missing = false,
): string => {
  if (missing) {
    return '';
  }

  const nullOptions = commonNullOptions(args);
  const booleanValue = type === 'boolean' ? parseTypedBoolean(value, nullOptions) : undefined;
  if (isNullLike(value, nullOptions) || booleanValue === null) {
    return '';
  }
  if (type === 'number') {
    const numberValue = Number(value);
    return Number.isInteger(numberValue) ? `${numberValue}.0` : String(numberValue);
  }
  if (type === 'integer' || type === 'decimal') {
    return value;
  }
  if (type === 'boolean') {
    return booleanValue ? '1' : '0';
  }
  if (type === 'datetime') {
    return value.replace('T', ' ');
  }
  return value;
};
