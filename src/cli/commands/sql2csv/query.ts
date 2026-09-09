import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';

import iconv from 'iconv-lite';

import { sqlLiteralValue } from '@cli/commands/sql2csv/expressions';
import { stringifySqlCellForExpression } from '@cli/commands/sql2csv/values';
import type { CliContext } from '@cli/run';
import type { SqlCell } from '@csv-types/sql2csv';
import { isNodeError } from '@helpers/node-errors';

/**
 * Splits fallback queries at UNION operators and records deduplication semantics.
 *
 * @param {string} query - SQL query text.
 * @returns {{ selects: string[]; distinct: boolean }} SELECT segments and distinct flag.
 */
export const splitUnionQueries = (query: string): { selects: string[]; distinct: boolean } => {
  const pattern = /\s+union(?:\s+all)?\s+/gi;
  const selects: string[] = [];
  let distinct = false;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(query)) !== null) {
    selects.push(query.slice(lastIndex, match.index));
    if (!/\s+union\s+all\s+/i.test(match[0])) {
      distinct = true;
    }
    lastIndex = pattern.lastIndex;
  }

  selects.push(query.slice(lastIndex));
  return { selects, distinct };
};

/**
 * Removes duplicate fallback result rows while preserving first occurrence order.
 *
 * @param {readonly (readonly SqlCell[])[]} rows - Candidate result rows.
 * @returns {SqlCell[][]} Stable unique rows.
 */
export const uniqueSqlRows = (rows: readonly (readonly SqlCell[])[]): SqlCell[][] => {
  const seen = new Set<string>();
  const uniqueRows: SqlCell[][] = [];

  for (const row of rows) {
    const key = JSON.stringify(row.map(stringifySqlCellForExpression));
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    uniqueRows.push([...row]);
  }

  return uniqueRows;
};

/**
 * Evaluates the supported fallback WHERE truthiness subset.
 *
 * @param {string} expression - WHERE expression text.
 * @returns {boolean} Whether the fallback row is included.
 */
export const sqlWhereValue = (expression: string): boolean => {
  const equality = /^(.+?)\s*=\s*(.+)$/.exec(expression.trim());
  if (equality) {
    const left = sqlLiteralValue(equality[1]);
    const right = sqlLiteralValue(equality[2]);
    return typeof left !== 'object' && typeof right !== 'object' && left === right;
  }

  const value = sqlLiteralValue(expression);
  if (typeof value === 'object') {
    return false;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric !== 0 : value.length > 0;
};

/**
 * Reads query text from an explicit file or injected standard input.
 *
 * @param {string | undefined} file - Query path or stdin sentinel.
 * @param {CliContext} context - Working directory and injectable input.
 * @param {string} encoding - Character encoding for file input.
 * @returns {Promise<string>} Decoded query text.
 */
export const readQuery = async (
  file: string | undefined,
  context: CliContext,
  encoding = 'utf-8',
): Promise<string> => {
  if (!file || file === '-') {
    return context.stdin ?? (await context.readStdin?.()) ?? '';
  }
  const path = isAbsolute(file) ? file : resolve(context.cwd, file);
  let buffer: Buffer;
  try {
    buffer = await readFile(path);
  } catch (error) {
    if (isNodeError(error) && error.code === 'ENOENT') {
      throw new Error(`FileNotFoundError: [Errno 2] No such file or directory: '${file}'`, {
        cause: error,
      });
    }
    if (isNodeError(error) && error.code === 'EISDIR') {
      throw new Error(`IsADirectoryError: [Errno 21] Is a directory: '${file}'`, { cause: error });
    }
    throw error;
  }
  if (!iconv.encodingExists(encoding)) {
    throw unknownEncodingError(encoding);
  }
  return iconv.decode(buffer, encoding);
};

const unknownEncodingError = (encoding: string): Error => {
  return new Error(`LookupError: unknown encoding: ${encoding}`);
};
