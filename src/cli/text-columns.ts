import type { CommonOptions } from '@csv-types/cli';
import { ColumnIdentifierError, resolveColumnIds, splitColumnList } from '@services/columns';

const textColumnSelectors = (options: CommonOptions): string[] =>
  (options.textColumns ?? []).flatMap(splitColumnList);

const matchingColumns = (
  selector: string,
  headers: readonly string[],
  options: CommonOptions,
): number[] | ColumnIdentifierError => {
  try {
    return resolveColumnIds([...headers], selector, { zero: options.zero });
  } catch (error) {
    if (!(error instanceof ColumnIdentifierError)) throw error;
    return error;
  }
};

/**
 * Resolves the `--text-columns` selectors that exist in one table.
 *
 * Selectors without a match are left out, because a command with several inputs
 * accepts a column that only one of them has.
 *
 * @param {CommonOptions} options - Parsed options with selectors and column numbering.
 * @param {readonly string[]} headers - Headers of one input table.
 * @returns {ReadonlySet<number>} Zero-based indexes of columns to keep as text.
 */
export const resolveTextColumns = (
  options: CommonOptions,
  headers: readonly string[],
): ReadonlySet<number> =>
  new Set(
    textColumnSelectors(options).flatMap((selector) => {
      const match = matchingColumns(selector, headers, options);
      return match instanceof ColumnIdentifierError ? [] : match;
    }),
  );

/**
 * Rejects a `--text-columns` selector that matches no input table.
 *
 * @param {CommonOptions} options - Parsed options with selectors and column numbering.
 * @param {readonly (readonly string[])[]} tables - Headers of every input table.
 * @returns {void}
 * @throws {ColumnIdentifierError} When a selector is unknown in all tables.
 */
export const requireTextColumns = (
  options: CommonOptions,
  tables: readonly (readonly string[])[],
): void => {
  for (const selector of textColumnSelectors(options)) {
    const matches = tables.map((headers) => matchingColumns(selector, headers, options));
    const [failure] = matches;
    if (
      failure instanceof ColumnIdentifierError &&
      matches.every((match) => match instanceof ColumnIdentifierError)
    ) {
      throw failure;
    }
  }
};

/**
 * Returns the parsing options that apply to the cells of one column.
 *
 * Cells of a text column are never read as null, apart from blank cells when
 * `--blanks` is off.
 *
 * @template T
 * @param {T} options - Parsed command options.
 * @param {ReadonlySet<number> | undefined} textColumns - Columns to keep as text.
 * @param {number} index - Zero-based column index.
 * @returns {T} The same options, or a copy with text-column null rules.
 */
export const columnOptions = <T extends CommonOptions>(
  options: T,
  textColumns: ReadonlySet<number> | undefined,
  index: number,
): T =>
  textColumns?.has(index)
    ? { ...options, blanks: true, nullValue: options.blanks ? undefined : [''] }
    : options;
