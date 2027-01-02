import type { CsvRow } from '@csv-types/public-csv';
import type {
  CsvCellChange,
  CsvColumn,
  CsvDiff,
  CsvTableData,
  DedupeCsvOptions,
  DiffCsvOptions,
} from '@csv-types/transforms';
import { CsvRangeError } from '@services/errors';
import { columnIndex, copyTable } from '@services/transforms';

/** JSON keeps the cell boundaries, so `a|b` and `a`, `b` stay different keys. */
const rowKey = (row: CsvRow, indexes: readonly number[]): string =>
  JSON.stringify(indexes.map((index) => row[index] ?? ''));

/**
 * Remove repeated rows.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @param {DedupeCsvOptions} options - Identifying columns and which row stays.
 * @returns {CsvTableData} Independent table with the kept rows in source order.
 * @throws {CsvRangeError} When a column does not exist or a row has more cells than the header.
 */
export const dedupeRows = (
  table: Readonly<CsvTableData>,
  options: DedupeCsvOptions = {},
): CsvTableData => {
  const { headers, rows } = copyTable(table);
  const indexes = options.columns
    ? keyIndexes(headers, options.columns, 'columns')
    : headers.map((_header, index) => index);
  const kept = new Map<string, number>();
  for (const [position, row] of rows.entries()) {
    const key = rowKey(row, indexes);
    if (options.keep === 'last' || !kept.has(key)) kept.set(key, position);
  }
  const positions = new Set(kept.values());
  return {
    headers,
    rows: table.rows.filter((_row, position) => positions.has(position)).map((row) => [...row]),
  };
};

const keyIndexes = (
  headers: readonly string[],
  columns: readonly CsvColumn[],
  path: string,
): number[] => {
  if (columns.length === 0) {
    throw new CsvRangeError('ERR_CSV_INVALID_VALUE', 'Name at least one column', { path });
  }
  return columns.map((column) => columnIndex(headers, column));
};

/**
 * Compare two tables by key.
 *
 * Column order and row order do not matter. Without a key the whole row
 * identifies it, so the result has only added and removed rows.
 *
 * @param {Readonly<CsvTableData>} before - First table.
 * @param {Readonly<CsvTableData>} after - Second table.
 * @param {DiffCsvOptions} options - Columns that identify a row.
 * @returns {CsvDiff} Added and removed columns and rows, and changed cells.
 * @throws {CsvRangeError} When a key column is missing, a key repeats, or a header repeats.
 */
export const diffCsvTables = (
  before: Readonly<CsvTableData>,
  after: Readonly<CsvTableData>,
  options: DiffCsvOptions = {},
): CsvDiff => {
  const left = comparedTable(before, 'first');
  const right = comparedTable(after, 'second');
  const addedColumns = right.headers.filter((header) => !left.headers.includes(header));
  const removedColumns = left.headers.filter((header) => !right.headers.includes(header));
  const result = { addedColumns, removedColumns };
  if (options.key === undefined) {
    if (addedColumns.length > 0 || removedColumns.length > 0) {
      throw new CsvRangeError(
        'ERR_CSV_INVALID_VALUE',
        'The tables have different columns; name the key columns to compare them',
        { path: 'key' },
      );
    }
    return { ...result, ...compareWholeRows(left, right) };
  }
  const columns = Array.isArray(options.key)
    ? (options.key as readonly CsvColumn[])
    : [options.key as CsvColumn];
  const keyColumns = keyIndexes(left.headers, columns, 'key').map((index) => left.headers[index]);
  return { ...result, ...compareByKey(left, right, keyColumns) };
};

const comparedTable = (table: Readonly<CsvTableData>, position: string): CsvTableData => {
  const copy = copyTable(table);
  const repeated = copy.headers.find((header, index) => copy.headers.indexOf(header) !== index);
  if (repeated !== undefined) {
    throw new CsvRangeError(
      'ERR_CSV_INVALID_VALUE',
      `The ${position} table repeats the column: ${repeated}`,
      { path: 'headers' },
    );
  }
  return copy;
};

type RowComparison = Omit<CsvDiff, 'addedColumns' | 'removedColumns'>;

const compareWholeRows = (left: CsvTableData, right: CsvTableData): RowComparison => {
  const leftIndexes = left.headers.map((_header, index) => index);
  const rightIndexes = left.headers.map((header) => right.headers.indexOf(header));
  const remaining = new Map<string, number>();
  for (const row of right.rows) {
    const key = rowKey(row, rightIndexes);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const removed = left.rows.filter((row) => !takeOne(remaining, rowKey(row, leftIndexes)));
  const added = right.rows.filter((row) => takeOne(remaining, rowKey(row, rightIndexes)));
  return {
    keyColumns: left.headers,
    added: { headers: right.headers, rows: added },
    removed: { headers: left.headers, rows: removed },
    changed: [],
  };
};

const takeOne = (remaining: Map<string, number>, key: string): boolean => {
  const count = remaining.get(key) ?? 0;
  if (count === 0) return false;
  remaining.set(key, count - 1);
  return true;
};

const compareByKey = (
  left: CsvTableData,
  right: CsvTableData,
  keyColumns: CsvRow,
): RowComparison => {
  const leftKey = keyColumns.map((column) => columnIndex(left.headers, column));
  const rightKey = keyColumns.map((column) => columnIndex(right.headers, column));
  const leftRows = rowsByKey(left, leftKey, 'first');
  const rightRows = rowsByKey(right, rightKey, 'second');
  const shared = left.headers
    .map((column, index) => ({ column, index, otherIndex: right.headers.indexOf(column) }))
    .filter(({ column, otherIndex }) => otherIndex >= 0 && !keyColumns.includes(column));
  const changed: CsvCellChange[] = [];
  for (const [key, row] of leftRows) {
    const other = rightRows.get(key);
    if (other === undefined) continue;
    for (const { column, index, otherIndex } of shared) {
      if (row[index] === other[otherIndex]) continue;
      changed.push({
        key: leftKey.map((keyIndex) => row[keyIndex]),
        column,
        before: row[index],
        after: other[otherIndex],
      });
    }
  }
  const missingFrom = (rows: Map<string, CsvRow>, others: Map<string, CsvRow>): CsvRow[] =>
    [...rows].filter(([key]) => !others.has(key)).map(([, row]) => row);
  return {
    keyColumns,
    added: { headers: right.headers, rows: missingFrom(rightRows, leftRows) },
    removed: { headers: left.headers, rows: missingFrom(leftRows, rightRows) },
    changed,
  };
};

const rowsByKey = (
  table: CsvTableData,
  indexes: readonly number[],
  position: string,
): Map<string, CsvRow> => {
  const rows = new Map<string, CsvRow>();
  for (const row of table.rows) {
    const key = rowKey(row, indexes);
    if (rows.has(key)) {
      throw new CsvRangeError(
        'ERR_CSV_INVALID_VALUE',
        `The ${position} table repeats the key: ${indexes.map((index) => row[index]).join(', ')}`,
        { path: 'key' },
      );
    }
    rows.set(key, row);
  }
  return rows;
};
