import { rowsWithLineNumbers } from '@cli/commands/helpers';
import { resolveColumnIds } from '@services/columns';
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
 * Projects one row and optionally prepends its output line number.
 *
 * @param {readonly string[]} row - Source header or data row.
 * @param {readonly number[]} selected - Source indexes in output order.
 * @param {CsvcutArgs} args - Parsed line-number options.
 * @param {number} rowNumber - One-based number for a data row.
 * @param {boolean} header - Whether the row is the header.
 * @returns {string[]} Newly allocated output row.
 */
export const csvcutOutputRow = (
  row: readonly string[],
  selected: readonly number[],
  args: CsvcutArgs,
  rowNumber: number,
  header: boolean,
): string[] => {
  const cells = selected.map((index) => valueAt(row, index));
  return args.linenumbers ? [header ? 'line_number' : String(rowNumber), ...cells] : cells;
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
  const headers = selected.map((index) => table.headers[index]);
  const rows = table.rows
    .map((row) => selected.map((index) => valueAt(row, index)))
    .filter((row) => !args.deleteEmptyRows || row.some((value) => value.length > 0));
  const output = args.linenumbers ? rowsWithLineNumbers(headers, rows, 1) : { headers, rows };

  return stringifyCsv([output.headers, ...output.rows], { addBom: args.addBom });
};
