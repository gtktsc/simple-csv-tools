import { lastOptionValue } from '@cli/options';
import { usageError } from '@cli/usage-error';
import { ColumnIdentifierError, resolveColumnIds } from '@services/columns';
import { type CsvTable, stringifyCsv, valueAt } from '@services/parsing/csv';

import { parseCsvcutArgs } from './arguments.js';

type CsvcutArgs = Awaited<ReturnType<typeof parseCsvcutArgs>>;

/**
 * Resolves included and excluded csvcut selectors to source indexes.
 *
 * @param {readonly string[]} headers - Effective table headers.
 * @param {CsvcutArgs} args - Parsed selection, numbering, and header options.
 * @returns {number[]} Included zero-based indexes in requested order.
 * @throws {Error} When required selectors cannot be resolved.
 */
export const csvcutSelectedColumns = (headers: readonly string[], args: CsvcutArgs): number[] => {
  const mutableHeaders = [...headers];
  const include = resolveColumnIds(mutableHeaders, args.columns, {
    zero: args.zero,
    defaultHeaders: args.noHeaderRow,
  });
  const exclude = new Set(
    args['not-columns']
      ? resolveColumnIds(mutableHeaders, args['not-columns'], {
          zero: args.zero,
          ignoreUnknown: true,
          excluded: true,
          defaultHeaders: args.noHeaderRow,
        })
      : [],
  );
  return include.filter((index) => !exclude.has(index));
};

/**
 * Applies `--rename` pairs and the line-number heading to the selected headers.
 *
 * @param {readonly string[]} headers - Effective table headers.
 * @param {readonly number[]} selected - Source indexes in output order.
 * @param {CsvcutArgs} args - Parsed rename, numbering, and line-number options.
 * @returns {string[]} Output header row.
 * @throws {CliError | ColumnIdentifierError} When a pair is malformed or names a column that is not written.
 */
export const csvcutOutputHeaders = (
  headers: readonly string[],
  selected: readonly number[],
  args: CsvcutArgs,
): string[] => {
  const names = new Map<number, string>();
  for (const pair of args.rename ?? []) {
    const { source, name } = renamePair(pair);
    const [index, ...others] = resolveColumnIds([...headers], source, { zero: args.zero });
    if (others.length > 0)
      throw usageError('simple-csv-cut', `argument --rename: '${source}' is more than one column`);
    if (!selected.includes(index))
      throw new ColumnIdentifierError(`Column '${headers[index]}' is in --rename but not written.`);
    names.set(index, name);
  }
  const output = selected.map((index) => names.get(index) ?? headers[index]);
  return args.linenumbers ? ['line_number', ...output] : output;
};

const renamePair = (pair: string): { source: string; name: string } => {
  const match = /^("(?:[^"]|"")*"|[^=]+)=(.+)$/su.exec(pair);
  if (!match)
    throw usageError('simple-csv-cut', `argument --rename: expected OLD=NEW, got '${pair}'`);
  return { source: match[1], name: match[2] };
};

/** Selects, filters, and numbers data rows in source order. */
export type CsvcutRowProjector = {
  /** Whether no later row can be written. */
  finished(): boolean;
  /** Returns the output row, or undefined for a row that is left out. */
  project(row: readonly string[]): string[] | undefined;
};

/**
 * Creates the row filter for `--delete-empty-rows`, `--offset`, and `--limit`.
 *
 * Line numbers count skipped rows too, so a number still points to its data row.
 *
 * @param {readonly number[]} selected - Source indexes in output order.
 * @param {CsvcutArgs} args - Parsed row options.
 * @returns {CsvcutRowProjector} Stateful projector for one pass over the input.
 */
export const csvcutRowProjector = (
  selected: readonly number[],
  args: CsvcutArgs,
): CsvcutRowProjector => {
  const offset = rowCount(args.offset, '--offset') ?? 0;
  const end = offset + (rowCount(args.limit, '--limit') ?? Number.POSITIVE_INFINITY);
  let position = 0;
  return {
    finished: () => position >= end,
    project: (row) => {
      const cells = selected.map((index) => valueAt(row, index));
      if (args.deleteEmptyRows && cells.every((value) => value.length === 0)) return undefined;
      position += 1;
      if (position <= offset || position > end) return undefined;
      return args.linenumbers ? [String(position), ...cells] : cells;
    },
  };
};

const rowCount = (value: number | undefined, option: string): number | undefined => {
  const count = lastOptionValue(value);
  if (count === undefined || count >= 0) return count;
  throw usageError(
    'simple-csv-cut',
    `argument ${option}: expected 0 or a positive number, got ${count}`,
  );
};

/**
 * Produces buffered csvcut output including filtering and optional line numbers.
 *
 * @param {CsvTable} table - Parsed source table.
 * @param {CsvcutArgs} args - Parsed projection and serialization options.
 * @returns {string} Complete projected CSV document.
 */
export const csvcutStdout = (table: CsvTable, args: CsvcutArgs): string => {
  const selected = csvcutSelectedColumns(table.headers, {
    ...args,
    noHeaderRow: table.defaultHeaders,
  });
  const headers = csvcutOutputHeaders(table.headers, selected, args);
  const projector = csvcutRowProjector(selected, args);
  const rows = table.rows.flatMap((row) => {
    const output = projector.project(row);
    return output ? [output] : [];
  });
  return stringifyCsv([headers, ...rows], { addBom: args.addBom });
};
