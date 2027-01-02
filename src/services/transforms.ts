import type { CsvRow } from '@csv-types/public-csv';
import type {
  CleanCsvOptions,
  CsvColumn,
  CsvColumnSummary,
  CsvTableData,
  CsvValueKind,
  JoinCsvOptions,
  SortCsvOptions,
  StackCsvOptions,
} from '@csv-types/transforms';
import { CsvRangeError } from '@services/errors';
import { compareDecimalValues } from '@services/inference/decimal-comparison';
import { validDateParts } from '@services/inference/typed-date-utils';

/**
 * Resolves a named or numeric column.
 *
 * @param {readonly string[]} headers - Column names in order.
 * @param {CsvColumn} column - Column name or zero-based position.
 * @returns {number} Zero-based position.
 * @throws {CsvRangeError} When the column does not exist.
 */
export const columnIndex = (headers: readonly string[], column: CsvColumn): number => {
  const index = typeof column === 'number' ? column : headers.indexOf(column);
  if (!Number.isInteger(index) || index < 0 || index >= headers.length) {
    throw new CsvRangeError('ERR_CSV_INVALID_VALUE', `Unknown CSV column: ${String(column)}`, {
      path: 'column',
    });
  }
  return index;
};

const validateRowWidth = (row: CsvRow, width: number, rowIndex: number): void => {
  if (row.length > width) {
    throw new CsvRangeError(
      'ERR_CSV_INVALID_VALUE',
      `row ${rowIndex + 1} contains ${row.length} cells for ${width} headers`,
      { line: rowIndex + 1 },
    );
  }
};

/**
 * Copies a table and pads short rows with empty cells.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @returns {CsvTableData} Independent rectangular table.
 * @throws {CsvRangeError} When a row has more cells than the header.
 */
export const copyTable = (table: Readonly<CsvTableData>): CsvTableData => ({
  headers: [...table.headers],
  rows: table.rows.map((row, rowIndex) => {
    validateRowWidth(row, table.headers.length, rowIndex);
    return table.headers.map((_header, index) => row[index] ?? '');
  }),
});

/**
 * Select and reorder columns without mutating input.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @param {readonly CsvColumn[]} columns - Named or numeric selectors in output order.
 * @returns {CsvTableData} Independent projected table.
 */
export const selectColumns = (
  table: Readonly<CsvTableData>,
  columns: readonly CsvColumn[],
): CsvTableData => {
  const indexes = columns.map((column) => columnIndex(table.headers, column));
  return {
    headers: indexes.map((index) => table.headers[index]),
    rows: table.rows.map((row) => indexes.map((index) => row[index] ?? '')),
  };
};

/**
 * Retain rows accepted by a typed predicate.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @param {(row: Readonly<CsvRow>, index: number) => boolean} predicate - Selection rule receiving source row index.
 * @returns {CsvTableData} Independent table containing accepted rows.
 */
export const filterRows = (
  table: Readonly<CsvTableData>,
  predicate: (row: Readonly<CsvRow>, index: number) => boolean,
): CsvTableData => ({
  headers: [...table.headers],
  rows: table.rows.filter(predicate).map((row) => [...row]),
});

/**
 * Normalize cell whitespace and ragged row widths.
 *
 * @param {readonly CsvRow[]} rows - Source rows copied before normalization.
 * @param {CleanCsvOptions} options - Target width, fill text, and trimming policy.
 * @returns {CsvRow[]} Rectangular normalized row copies.
 * @throws {CsvRangeError} When requested width is negative or fractional.
 */
export const cleanRows = (rows: readonly CsvRow[], options: CleanCsvOptions = {}): CsvRow[] => {
  const width = options.width ?? rows.reduce((widest, row) => Math.max(widest, row.length), 0);
  if (!Number.isInteger(width) || width < 0) {
    throw new CsvRangeError('ERR_CSV_INVALID_VALUE', 'width must be a non-negative integer', {
      path: 'width',
    });
  }
  const fill = options.fill ?? '';
  return rows.map((source) => {
    const row = source.slice(0, width).map((cell) => (options.trim ? cell.trim() : cell));
    return [...row, ...Array.from({ length: width - row.length }, () => fill)];
  });
};

const joinHeaders = (left: CsvTableData, right: CsvTableData, rightKey: number): CsvRow => {
  const additions = right.headers.filter((_header, index) => index !== rightKey);
  const duplicate = additions.find((header) => left.headers.includes(header));
  if (duplicate !== undefined) {
    throw new CsvRangeError('ERR_CSV_INVALID_VALUE', `Duplicate joined column: ${duplicate}`, {
      path: 'headers',
    });
  }
  return [...left.headers, ...additions];
};

const appendedRightCells = (row: readonly string[], key: number): CsvRow =>
  row.filter((_cell, index) => index !== key);

/**
 * Join two tables by key while preserving duplicate-key matches.
 *
 * @param {Readonly<CsvTableData>} left - Left table copied before matching.
 * @param {Readonly<CsvTableData>} right - Right table copied before indexing.
 * @param {JoinCsvOptions} options - Key selectors and inner/left/right/full join kind.
 * @returns {CsvTableData} Joined table with deterministic source-order matches.
 * @throws {CsvRangeError} When keys are invalid, non-key headers collide, or rows exceed header width.
 */
export const joinCsvTables = (
  left: Readonly<CsvTableData>,
  right: Readonly<CsvTableData>,
  options: JoinCsvOptions,
): CsvTableData => {
  const leftTable = copyTable(left);
  const rightTable = copyTable(right);
  const leftKey = columnIndex(leftTable.headers, options.leftKey);
  const rightKey = columnIndex(rightTable.headers, options.rightKey ?? options.leftKey);
  const headers = joinHeaders(leftTable, rightTable, rightKey);
  const rightByKey = new Map<string, CsvRow[]>();
  for (const row of rightTable.rows) {
    const key = row[rightKey];
    const matches = rightByKey.get(key);
    if (matches) matches.push(row);
    else rightByKey.set(key, [row]);
  }
  const matchedRight = new Set<CsvRow>();
  const rows: CsvRow[] = [];
  const rightWidth = rightTable.headers.length - 1;

  for (const leftRow of leftTable.rows) {
    const matches = rightByKey.get(leftRow[leftKey]) ?? [];
    if (matches.length === 0 && includesUnmatchedLeftRows(options.kind)) {
      rows.push([...leftRow, ...Array.from({ length: rightWidth }, () => '')]);
    }
    for (const rightRow of matches) {
      matchedRight.add(rightRow);
      rows.push([...leftRow, ...appendedRightCells(rightRow, rightKey)]);
    }
  }

  if (includesUnmatchedRightRows(options.kind)) {
    for (const rightRow of rightTable.rows) {
      if (matchedRight.has(rightRow)) continue;
      rows.push([
        ...leftTable.headers.map((_header, index) => (index === leftKey ? rightRow[rightKey] : '')),
        ...appendedRightCells(rightRow, rightKey),
      ]);
    }
  }
  return { headers, rows };
};

const includesUnmatchedLeftRows = (kind: JoinCsvOptions['kind']): boolean =>
  kind === 'left' || kind === 'full';

const includesUnmatchedRightRows = (kind: JoinCsvOptions['kind']): boolean =>
  kind === 'right' || kind === 'full';

/**
 * Stack tables with strict or unioned schemas.
 *
 * @param {readonly Readonly<CsvTableData>[]} tables - Tables in append order.
 * @param {StackCsvOptions} options - Strict-header or union-schema behavior.
 * @returns {CsvTableData} Independent table containing every source row.
 * @throws {CsvRangeError} When schemas mismatch, union headers repeat, or rows exceed header width.
 */
export const stackCsvTables = (
  tables: readonly Readonly<CsvTableData>[],
  options: StackCsvOptions = {},
): CsvTableData => {
  if (tables.length === 0) return { headers: [], rows: [] };
  const headers =
    options.mode === 'union'
      ? [...new Set(tables.flatMap((table) => table.headers))]
      : [...tables[0].headers];
  const rows = tables.flatMap((table) => {
    if (options.mode === 'union' && new Set(table.headers).size !== table.headers.length) {
      throw new CsvRangeError('ERR_CSV_INVALID_VALUE', 'Union stacks require unique column names', {
        path: 'headers',
      });
    }
    if (
      options.mode !== 'union' &&
      (table.headers.length !== headers.length ||
        table.headers.some((header, index) => header !== headers[index]))
    ) {
      throw new CsvRangeError('ERR_CSV_INVALID_VALUE', 'Stacked CSV headers must match', {
        path: 'headers',
      });
    }
    const indexes = headers.map((header, index) =>
      options.mode === 'union' ? table.headers.indexOf(header) : index,
    );
    return table.rows.map((row, rowIndex) => {
      validateRowWidth(row, table.headers.length, rowIndex);
      return indexes.map((index) => (index < 0 ? '' : (row[index] ?? '')));
    });
  });
  return { headers, rows };
};

const decimalCell = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu;

/** Numbers come first, then other text, then empty cells. */
const numericRank = (value: string): number => {
  if (value === '') return 2;
  return decimalCell.test(value) ? 0 : 1;
};

const compareNumericCells = (left: string, right: string, direction: number): number => {
  const rank = numericRank(left);
  const rankDifference = rank - numericRank(right);
  if (rankDifference !== 0) return rankDifference;
  return direction * (rank === 0 ? compareDecimalValues(left, right) : left.localeCompare(right));
};

const rowComparator = (
  headers: readonly string[],
  options: SortCsvOptions,
): ((left: CsvRow, right: CsvRow) => number) => {
  const index = columnIndex(headers, options.column);
  const direction = options.direction === 'descending' ? -1 : 1;
  return (left, right) => {
    const leftCell = left[index] ?? '';
    const rightCell = right[index] ?? '';
    return options.numeric
      ? compareNumericCells(leftCell.trim(), rightCell.trim(), direction)
      : direction * leftCell.localeCompare(rightCell);
  };
};

/**
 * Stable-sort table rows by one or more columns.
 *
 * With `numeric`, numbers come first, then other text, then empty cells. The
 * direction changes the order inside each group.
 *
 * @param {Readonly<CsvTableData>} table - Source table copied before sorting.
 * @param {SortCsvOptions | readonly SortCsvOptions[]} options - Sort rules; later rules break ties.
 * @returns {CsvTableData} Stably ordered independent table.
 */
export const sortRows = (
  table: Readonly<CsvTableData>,
  options: SortCsvOptions | readonly SortCsvOptions[],
): CsvTableData => {
  const rules = Array.isArray(options)
    ? (options as readonly SortCsvOptions[])
    : [options as SortCsvOptions];
  const comparators = rules.map((rule) => rowComparator(table.headers, rule));
  const rows = table.rows
    .map((row) => [...row])
    .sort((left, right) => {
      for (const compare of comparators) {
        const order = compare(left, right);
        if (order !== 0) return order;
      }
      return 0;
    });
  return { headers: [...table.headers], rows };
};

/**
 * Rename columns without changing their order.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @param {Readonly<Record<string, string>>} names - New name for each old name.
 * @returns {CsvTableData} Independent table with new headers.
 * @throws {CsvRangeError} When an old name is missing or a new name is already taken.
 */
export const renameColumns = (
  table: Readonly<CsvTableData>,
  names: Readonly<Record<string, string>>,
): CsvTableData => {
  const headers = [...table.headers];
  for (const [name, renamed] of Object.entries(names)) {
    headers[columnIndex(table.headers, name)] = renamed;
  }
  for (const renamed of Object.values(names)) {
    if (headers.indexOf(renamed) !== headers.lastIndexOf(renamed)) {
      throw new CsvRangeError('ERR_CSV_INVALID_VALUE', `CSV column already exists: ${renamed}`, {
        path: 'headers',
      });
    }
  }
  return { headers, rows: table.rows.map((row) => [...row]) };
};

/**
 * Turn columns into rows. The first column becomes the new header row.
 *
 * @param {Readonly<CsvTableData>} table - Source headers and rows.
 * @returns {CsvTableData} Independent transposed table.
 * @throws {CsvRangeError} When a row has more cells than the header.
 */
export const transposeTable = (table: Readonly<CsvTableData>): CsvTableData => {
  const source = copyTable(table);
  const [headers = [], ...rows] = source.headers.map((header, index) => [
    header,
    ...source.rows.map((row) => row[index]),
  ]);
  return { headers, rows };
};

/**
 * Infer one cell using small, deterministic TypeScript-native rules.
 *
 * @param {string} value - Raw cell text.
 * @returns {CsvValueKind} Empty, boolean, integer, number, date, or text classification.
 */
export const inferCsvValue = (value: string): CsvValueKind => {
  if (value === '') return 'empty';
  if (/^(?:true|false)$/i.test(value)) return 'boolean';
  if (/^[+-]?\d+$/.test(value)) return 'integer';
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return 'number';
  const date = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(value);
  if (
    date &&
    validDateParts(Number(date[1]), Number(date[2]), Number(date[3])) &&
    !Number.isNaN(Date.parse(value))
  )
    return 'date';
  return 'text';
};

/**
 * Summarize counts, cardinality, inferred kind, and numeric mean.
 *
 * @param {Readonly<CsvTableData>} table - Source table read without mutation.
 * @returns {CsvColumnSummary[]} Per-column summaries in header order.
 */
export const summarizeCsv = (table: Readonly<CsvTableData>): CsvColumnSummary[] => {
  return table.headers.map((column, index) => {
    const values = table.rows.map((row) => row[index] ?? '');
    const nonEmpty = values.filter((value) => value !== '');
    const kinds = nonEmpty.map(inferCsvValue);
    const mean = columnMean(nonEmpty);
    return {
      column,
      count: values.length,
      empty: values.length - nonEmpty.length,
      distinct: new Set(values).size,
      kind: columnKind(kinds),
      ...(mean === undefined ? {} : { mean }),
    };
  });
};

/** Spaces around a number do not matter; text such as `0x10` is not a number here. */
const columnMean = (values: readonly string[]): number | undefined => {
  const kinds = new Set(values.map((value) => inferCsvValue(value.trim())));
  if (![...kinds].every((kind) => kind === 'integer' || kind === 'number')) return undefined;
  const numbers = values.map(Number);
  return numbers.length > 0 && numbers.every(Number.isFinite)
    ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length
    : undefined;
};

const columnKind = (kinds: readonly CsvValueKind[]): CsvValueKind => {
  const distinct = new Set(kinds);
  if (distinct.size === 0) return 'empty';
  if (distinct.size === 1) return kinds[0];
  return [...distinct].every((kind) => kind === 'integer' || kind === 'number') ? 'number' : 'text';
};
