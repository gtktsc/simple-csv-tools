import { readCommandInput } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import type { CsvDiff } from '@csv-types/transforms';
import { resolveColumnIds } from '@services/columns';
import { csvSniffWarning, type CsvTable, parseCsv, stringifyCsv } from '@services/parsing/csv';
import { diffCsvTables } from '@services/table-comparison';

import { parseCsvdiffArgs } from './arguments.js';

type CsvdiffArgs = Awaited<ReturnType<typeof parseCsvdiffArgs>>;

const DIFFERENT_EXIT_CODE = 3;

/**
 * Compares two CSV files and writes the differences as CSV.
 *
 * @param {string[]} argv - Raw csvdiff arguments with two input paths.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} One row per difference, warnings, and exit status.
 */
export const csvdiff = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvdiffArgs(argv);
  const [before, after] = await Promise.all(
    args._.map((path) => loadTable(String(path), args, context)),
  );
  const key = args.columns
    ? resolveColumnIds(before.table.headers, args.columns, {
        zero: args.zero,
        defaultHeaders: before.table.defaultHeaders,
      }).map((index) => before.table.headers[index])
    : undefined;
  const diff = diffCsvTables(before.table, after.table, { key });
  const rows = key ? keyedRows(diff) : wholeRows(diff);
  const header = key
    ? ['change', ...diff.keyColumns, 'column', 'before', 'after']
    : ['change', ...diff.keyColumns];
  return {
    exitCode: args.exitCode && rows.length > 0 ? DIFFERENT_EXIT_CODE : 0,
    stdout: stringifyCsv([header, ...rows], { addBom: args.addBom }),
    stderr: [...new Set([before.warning, after.warning])].join(''),
  };
};

const loadTable = async (
  path: string,
  args: CsvdiffArgs,
  context: CliContext,
): Promise<{ table: CsvTable; warning: string }> => {
  const input = await readCommandInput(path, context, args.encoding);
  // Other commands double a CRLF inside a stdin cell; here that would be a false difference.
  return { table: parseCsv(input, commonDialect(args)), warning: csvSniffWarning(input, args) };
};

const wholeRows = (diff: CsvDiff): string[][] => [
  ...diff.removed.rows.map((row) => ['removed', ...row]),
  ...reorderedRows(diff.added, diff.keyColumns).map((row) => ['added', ...row]),
];

const reorderedRows = (
  { headers, rows }: CsvDiff['added'],
  columns: readonly string[],
): string[][] => {
  const indexes = columns.map((column) => headers.indexOf(column));
  return rows.map((row) => indexes.map((index) => row[index]));
};

const keyedRows = (diff: CsvDiff): string[][] => {
  const noKey = diff.keyColumns.map(() => '');
  return [
    ...diff.removedColumns.map((column) => ['column-removed', ...noKey, column, '', '']),
    ...diff.addedColumns.map((column) => ['column-added', ...noKey, column, '', '']),
    ...presentCells(diff.removed, diff.keyColumns).map(({ key, column, value }) => [
      'removed',
      ...key,
      column,
      value,
      '',
    ]),
    ...diff.changed.map(({ key, column, before, after }) => [
      'changed',
      ...key,
      column,
      before,
      after,
    ]),
    ...presentCells(diff.added, diff.keyColumns).map(({ key, column, value }) => [
      'added',
      ...key,
      column,
      '',
      value,
    ]),
  ];
};

type PresentCell = { key: string[]; column: string; value: string };

/** Lists the filled cells of each row, or one blank entry for a row that only has a key. */
const presentCells = (
  { headers, rows }: CsvDiff['added'],
  keyColumns: readonly string[],
): PresentCell[] =>
  rows.flatMap((row) => {
    const key = keyColumns.map((column) => row[headers.indexOf(column)]);
    const cells = headers.flatMap((column, index) =>
      keyColumns.includes(column) || row[index] === '' ? [] : [{ key, column, value: row[index] }],
    );
    return cells.length > 0 ? cells : [{ key, column: '', value: '' }];
  });
