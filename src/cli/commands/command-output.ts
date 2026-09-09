import { helpersSourcePath } from '@cli/commands/argparse-core';
import type { PositionalArgs } from '@csv-types/cli';
import { makeDefaultHeaders } from '@helpers/default-headers';

/**
 * Reads the first positional input filename from parsed command arguments.
 *
 * @param {PositionalArgs} args - Parsed arguments containing the positional array.
 * @returns {string | undefined} Stringified first value, or undefined when absent.
 */
export const positionalFile = (args: PositionalArgs): string | undefined => {
  const value = args._[0];
  return value === undefined ? undefined : String(value);
};

/**
 * Formats headers with padded column numbers.
 *
 * @param {readonly string[]} headers - Column names in display order.
 * @param {boolean} zero - Whether numbering starts at zero instead of one.
 * @param {boolean} addBom - Whether output begins with a UTF-8 BOM character.
 * @returns {string} Newline-terminated listing, or optional BOM for an empty table.
 */
export const formatNames = (headers: readonly string[], zero = false, addBom = false): string => {
  const names = headers
    .map((header, index) => `${String(zero ? index : index + 1).padStart(3)}: ${header}`)
    .join('\n')
    .concat(headers.length > 0 ? '\n' : '');
  return `${addBom ? '\uFEFF' : ''}${names}`;
};

/**
 * Prepends a generated line-number column to headers and rows.
 *
 * @param {readonly string[]} headers - Original column names.
 * @param {readonly string[][]} rows - Source rows copied into the result.
 * @param {number} start - Number assigned to the first row.
 * @param {string} header - Name of the inserted leading column.
 * @returns {{ headers: string[]; rows: string[][] }} Newly allocated numbered table.
 */
export const rowsWithLineNumbers = (
  headers: readonly string[],
  rows: readonly string[][],
  start = 1,
  header = 'line_number',
): { headers: string[]; rows: string[][] } => {
  return {
    headers: [header, ...headers],
    rows: rows.map((row, index) => [String(start + index), ...row]),
  };
};

/**
 * Replaces empty and duplicate headers while emitting warnings.
 *
 * @param {readonly string[]} headers - Raw parsed column names.
 * @param {string} cwd - Reserved working-directory input retained for compatibility.
 * @returns {{ headers: string[]; stderr: string }} Unique names and accumulated warnings.
 */
export const normalizeTypedHeaders = (
  headers: readonly string[],
  cwd: string,
): { headers: string[]; stderr: string } => {
  // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator -- Preserve the reserved parameter without side effects.
  void cwd;
  const defaults = makeDefaultHeaders(headers.length);
  const used = new Set<string>();
  const normalized: string[] = [];
  let stderr = '';
  for (const [index, header] of headers.entries()) {
    const base = header === '' ? defaults[index] : header;
    if (header === '') {
      stderr += `${helpersSourcePath}:272: UnnamedColumnWarning: Column ${index} has no name. Using "${base}".
  warn_unnamed_column(i, new_value)
`;
    }

    let name = base;
    let occurrence = 2;
    while (used.has(name)) {
      name = `${base}_${occurrence}`;
      occurrence += 1;
    }
    if (name !== base) {
      stderr += `${helpersSourcePath}:288: DuplicateColumnWarning: Column name "${base}" already exists in Table. Column will be renamed to "${name}".
  warn_duplicate_column(new_value, final_value)
`;
    }
    used.add(name);
    normalized.push(name);
  }
  return { headers: normalized, stderr };
};

/**
 * Rejects typed rows wider than the normalized table header.
 *
 * @param {readonly string[]} headers - Effective table columns.
 * @param {readonly string[][]} rows - Candidate rows in data order.
 * @returns {void}
 * @throws {Error} When any row contains surplus values.
 */
export const validateTypedRows = (headers: readonly string[], rows: readonly string[][]): void => {
  rows.forEach((row, index) => {
    if (row.length > headers.length) {
      throw new Error(
        `ValueError: Row ${index} has ${row.length} values, but Table only has ${headers.length} columns.`,
      );
    }
  });
};
