import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { commonInferenceOptions, type CommonOptions } from '@cli/options';
import { stripWhitespace } from '@helpers/whitespace';
import { resolveColumnIds } from '@services/columns';
import { exactTypedDecimalKey } from '@services/inference/exact-decimal';
import { formatTypedCsvCell, type TypedColumnType } from '@services/inference/typed';
import { type CsvTable, valueAt } from '@services/parsing/csv';

type CsvjoinArgs = CommonOptions & {
  columns?: string;
  outer?: boolean;
  left?: boolean;
  right?: boolean;
};
type JoinTable = CsvTable & { columnTypes: TypedColumnType[] };
type JoinResult = { table: JoinTable; stderr: string };

type JoinKey = string | symbol;

const sourcePath = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'csvjoin.ts');

/**
 * Joins two typed tables according to sequential, inner, left, right, or outer mode.
 *
 * @param {JoinTable} left - Accumulated left table.
 * @param {JoinTable} right - Next table to merge.
 * @param {CsvjoinArgs} args - Parsed join and inference options.
 * @param {number} leftKey - Zero-based left join column.
 * @param {number} rightKey - Zero-based right join column.
 * @returns {JoinResult} Joined table and duplicate-header warnings.
 */
export const joinPair = (
  left: JoinTable,
  right: JoinTable,
  args: CsvjoinArgs,
  leftKey: number,
  rightKey: number,
): JoinResult => {
  if (!args.columns) return sequentialJoin(left, right);
  if (args.outer) return outerJoin(left, right, leftKey, rightKey, args);
  if (args.right) return rightJoin(left, right, leftKey, rightKey, args);
  return leftOrInnerJoin(left, right, leftKey, rightKey, Boolean(args.left), args);
};

/**
 * Resolves one shared or per-table join selector for every input table.
 *
 * @param {JoinTable[]} tables - Typed tables in command input order.
 * @param {string} columns - Comma-separated column names or numbers.
 * @returns {number[]} Zero-based join column for each table.
 * @throws {Error} When a selector cannot be resolved.
 */
export const resolveJoinColumnIds = (tables: JoinTable[], columns: string): number[] => {
  const names = columns.split(',').map(stripWhitespace);
  const expanded = names.length === 1 ? tables.map(() => names[0]) : names;
  return tables.map(
    (table, index) =>
      resolveColumnIds(table.headers, expanded[index], {
        zero: false,
        defaultHeaders: table.defaultHeaders,
      })[0],
  );
};

const sequentialJoin = (left: JoinTable, right: JoinTable): JoinResult => {
  const rightHeaders = dedupeHeaders(right.headers, new Set(left.headers));
  const headers = [...left.headers, ...rightHeaders.headers];
  const rows: string[][] = [];
  for (let index = 0; index < Math.max(left.rows.length, right.rows.length); index += 1) {
    rows.push([
      ...left.headers.map((_, column) => valueAt(left.rows[index] ?? [], column)),
      ...right.headers.map((_, column) => valueAt(right.rows[index] ?? [], column)),
    ]);
  }
  return {
    table: { headers, rows, columnTypes: [...left.columnTypes, ...right.columnTypes] },
    stderr: rightHeaders.stderr,
  };
};

const leftOrInnerJoin = (
  left: JoinTable,
  right: JoinTable,
  leftKey: number,
  rightKey: number,
  keepUnmatchedLeft: boolean,
  args: CsvjoinArgs,
): JoinResult => {
  const rightHeaders = right.headers.filter((_, index) => index !== rightKey);
  const deduped = dedupeHeaders(rightHeaders, new Set(left.headers));
  const rightIndexes = right.headers.map((_, index) => index).filter((index) => index !== rightKey);
  const rightByKey = rowsByKey(right.rows, rightKey, right.columnTypes[rightKey], args);
  const rows = left.rows.flatMap((leftRow) => {
    const matches =
      rightByKey.get(joinKey(leftRow, leftKey, left.columnTypes[leftKey], args)) ?? [];
    if (matches.length === 0) {
      return keepUnmatchedLeft
        ? [[...rowForHeaders(leftRow, left.headers), ...rightIndexes.map(() => '')]]
        : [];
    }
    return matches.map((rightRow) => [
      ...rowForHeaders(leftRow, left.headers),
      ...rightIndexes.map((index) => valueAt(rightRow, index)),
    ]);
  });
  return {
    table: {
      headers: [...left.headers, ...deduped.headers],
      rows,
      columnTypes: [
        ...left.columnTypes,
        ...right.columnTypes.filter((_, index) => index !== rightKey),
      ],
    },
    stderr: deduped.stderr,
  };
};

const rightJoin = (
  left: JoinTable,
  right: JoinTable,
  leftKey: number,
  rightKey: number,
  args: CsvjoinArgs,
): JoinResult => {
  const leftIndexes = left.headers.map((_, index) => index).filter((index) => index !== leftKey);
  const deduped = dedupeHeaders(
    leftIndexes.map((index) => left.headers[index]),
    new Set(right.headers),
  );
  const leftByKey = rowsByKey(left.rows, leftKey, left.columnTypes[leftKey], args);
  const rows = right.rows.flatMap((rightRow) => {
    const matches =
      leftByKey.get(joinKey(rightRow, rightKey, right.columnTypes[rightKey], args)) ?? [];
    if (matches.length === 0) {
      return [[...rowForHeaders(rightRow, right.headers), ...leftIndexes.map(() => '')]];
    }
    return matches.map((leftRow) => [
      ...rowForHeaders(rightRow, right.headers),
      ...leftIndexes.map((index) => valueAt(leftRow, index)),
    ]);
  });
  return {
    table: {
      headers: [...right.headers, ...deduped.headers],
      rows,
      columnTypes: [...right.columnTypes, ...leftIndexes.map((index) => left.columnTypes[index])],
    },
    stderr: deduped.stderr,
  };
};

const outerJoin = (
  left: JoinTable,
  right: JoinTable,
  leftKey: number,
  rightKey: number,
  args: CsvjoinArgs,
): JoinResult => {
  const rightHeaders = dedupeHeaders(right.headers, new Set(left.headers));
  const rightByKey = indexedRowsByKey(right.rows, rightKey, right.columnTypes[rightKey], args);
  const matchedIndexes = new Set<number>();
  const rows = left.rows.flatMap((leftRow) => {
    const matches =
      rightByKey.get(joinKey(leftRow, leftKey, left.columnTypes[leftKey], args)) ?? [];
    if (matches.length === 0) {
      return [[...rowForHeaders(leftRow, left.headers), ...right.headers.map(() => '')]];
    }
    return matches.map(({ row, index }) => {
      matchedIndexes.add(index);
      return [...rowForHeaders(leftRow, left.headers), ...rowForHeaders(row, right.headers)];
    });
  });
  for (const [index, rightRow] of right.rows.entries()) {
    if (!matchedIndexes.has(index)) {
      rows.push([...left.headers.map(() => ''), ...rowForHeaders(rightRow, right.headers)]);
    }
  }
  return {
    table: {
      headers: [...left.headers, ...rightHeaders.headers],
      rows,
      columnTypes: [...left.columnTypes, ...right.columnTypes],
    },
    stderr: rightHeaders.stderr,
  };
};

const rowForHeaders = (row: readonly string[], headers: readonly string[]): string[] =>
  headers.map((_, index) => valueAt(row, index));

const rowsByKey = (
  rows: readonly string[][],
  keyIndex: number,
  keyType: TypedColumnType,
  args: CsvjoinArgs,
): Map<JoinKey, string[][]> => {
  const keyed = new Map<JoinKey, string[][]>();
  for (const row of rows) {
    const key = joinKey(row, keyIndex, keyType, args);
    keyed.set(key, [...(keyed.get(key) ?? []), row]);
  }
  return keyed;
};

const indexedRowsByKey = (
  rows: readonly string[][],
  keyIndex: number,
  keyType: TypedColumnType,
  args: CsvjoinArgs,
): Map<JoinKey, Array<{ row: string[]; index: number }>> => {
  const keyed = new Map<JoinKey, Array<{ row: string[]; index: number }>>();
  for (const [index, row] of rows.entries()) {
    const key = joinKey(row, keyIndex, keyType, args);
    keyed.set(key, [...(keyed.get(key) ?? []), { row, index }]);
  }
  return keyed;
};

const joinKey = (
  row: readonly string[],
  keyIndex: number,
  keyType: TypedColumnType,
  args: CsvjoinArgs,
): JoinKey => {
  const formatted = formatTypedCsvCell(valueAt(row, keyIndex), keyType, {
    ...commonInferenceOptions(args),
    datetimeSeparator: 'T',
  });
  if (formatted === '') return '';
  if (keyType === 'boolean') return formatted === 'True' ? 'number:finite:+1e0' : 'number:finite:0';
  if (keyType === 'number') {
    const exactKey = exactTypedDecimalKey(formatted);
    return exactKey === null ? Symbol('Decimal NaN') : `number:${exactKey as string}`;
  }
  return `${keyType}:${formatted}`;
};

const dedupeHeaders = (
  headers: readonly string[],
  used: Set<string>,
): { headers: string[]; stderr: string } => {
  let stderr = '';
  const reserved = new Set(used);
  const deduped = headers.map((header) => {
    let candidate = header;
    if (reserved.has(candidate)) candidate = `${header}2`;
    const duplicateCandidate = candidate;
    let suffix = 2;
    while (used.has(candidate)) {
      candidate = `${duplicateCandidate}_${suffix}`;
      suffix += 1;
    }
    if (candidate !== duplicateCandidate) stderr += duplicateWarning(duplicateCandidate, candidate);
    used.add(candidate);
    return candidate;
  });
  return { headers: deduped, stderr };
};

const duplicateWarning = (columnName: string, finalName: string): string =>
  `${sourcePath}:288: DuplicateColumnWarning: Column name "${columnName}" already exists in Table. Column will be renamed to "${finalName}".
  warn_duplicate_column(new_value, final_value)
`;
