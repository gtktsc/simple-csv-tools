import type { ColumnIdentifierOptions, ParseColumnIdentifierOptions } from '@csv-types/columns';
import { stringRepr } from '@helpers/value-repr';
import { CsvRangeError } from '@services/errors';
import { isDigitString, normalizeIntegerText } from '@services/inference/number-format';

export type { ColumnIdentifierOptions, ParseColumnIdentifierOptions } from '@csv-types/columns';

/** Range error identifying an invalid named, numeric, or ranged column selector. */
export class ColumnIdentifierError extends CsvRangeError {
  /**
   * Create a column-scoped public range error.
   *
   * @param {string} message - Diagnostic text.
   */
  public constructor(message: string) {
    super('ERR_CSV_INVALID_VALUE', message, { path: 'column' });
    this.name = 'ColumnIdentifierError';
  }
}

/**
 * Resolve one named or numeric selector against ordered column names.
 *
 * @param {readonly string[]} columnNames - Available headers in source order.
 * @param {string | number} identifier - Header name or numeric column selector.
 * @param {Pick<ParseColumnIdentifierOptions, 'columnOffset'>} options - Optional numeric offset.
 * @returns {number} Zero-based matching column index.
 * @throws {ColumnIdentifierError} When no column matches.
 */
export const matchColumnIdentifier = (
  columnNames: readonly string[],
  identifier: string | number,
  options: Pick<ParseColumnIdentifierOptions, 'columnOffset'> = {},
): number => {
  return matchIdentifier(columnNames, String(identifier), {
    columnOffset: options.columnOffset,
  });
};

/**
 * Expand a selector list, ranges, and exclusions without mutating headers.
 *
 * @param {string | undefined} specification - Comma-separated selector expression.
 * @param {readonly string[]} columnNames - Available headers in source order.
 * @param {ParseColumnIdentifierOptions} options - Offset and exclusion behavior.
 * @returns {number[]} Zero-based indexes in requested order, including deliberate duplicates.
 */
export const parseColumnIdentifiers = (
  specification: string | undefined,
  columnNames: readonly string[],
  options: ParseColumnIdentifierOptions = {},
): number[] => {
  if (columnNames.length === 0) {
    return [];
  }

  const columns = specification
    ? parseIdentifierList(specification, columnNames, { columnOffset: options.columnOffset })
    : columnNames.map((_, index) => index);
  const excludes = options.excludedColumns
    ? parseIdentifierList(options.excludedColumns, columnNames, {
        columnOffset: options.columnOffset,
        excluded: true,
        ignoreUnknown: true,
      })
    : [];
  const excluded = new Set(excludes);
  return columns.filter((column) => !excluded.has(column));
};

/**
 * Resolve transform-facing column identifiers using configured zero and offset semantics.
 *
 * @param {string[]} headers - Available table headers.
 * @param {string | undefined} specification - Optional selector list.
 * @param {ColumnIdentifierOptions} options - Numeric indexing and unknown-column behavior.
 * @returns {number[]} Zero-based selected column indexes.
 */
export const resolveColumnIds = (
  headers: string[],
  specification: string | undefined,
  options: ColumnIdentifierOptions = {},
): number[] => {
  if (!specification) {
    return headers.map((_, index) => index);
  }

  return parseIdentifierList(specification, headers, options);
};

/**
 * Split a comma-separated selector list, keeping commas inside double quotes.
 *
 * Quotes stay in the returned tokens; an unfinished quote is ordinary text.
 *
 * @param {string} specification - Selector list such as `id,"Last, First",3-5`.
 * @returns {string[]} Selector tokens in source order.
 */
export const splitColumnList = (specification: string): string[] =>
  specification.match(/(?<=^|,)(?:"(?:[^"]|"")*"(?=,|$)|[^,]*)/gu) ?? [];

const quotedColumnName = (token: string): string | undefined =>
  /^"(?:[^"]|"")*"$/u.test(token) ? token.slice(1, -1).replaceAll('""', '"') : undefined;

const unknownQuotedColumn = (
  columnNames: readonly string[],
  name: string,
  options: ColumnIdentifierOptions,
): ColumnIdentifierError =>
  new ColumnIdentifierError(
    `Column '${name}' is invalid. Quoted selectors match column names only. Column names are: ${formatColumnNames(columnNames, options)}`,
  );

const parseIdentifierList = (
  specification: string,
  columnNames: readonly string[],
  options: ColumnIdentifierOptions,
): number[] => {
  const columns: number[] = [];

  for (const token of splitColumnList(specification)) {
    const quotedName = quotedColumnName(token);
    if (quotedName !== undefined && !columnNames.includes(token)) {
      const index = columnNames.indexOf(quotedName);
      if (index !== -1) columns.push(index);
      else if (!options.ignoreUnknown) throw unknownQuotedColumn(columnNames, quotedName, options);
      continue;
    }
    try {
      columns.push(matchIdentifier(columnNames, token, options));
      continue;
    } catch (error) {
      if (!(error instanceof ColumnIdentifierError)) {
        throw error;
      }

      const range = parseRange(token, columnNames.length, options.excluded);
      if (range) {
        for (const identifier of range) {
          columns.push(matchNumericIdentifier(columnNames, identifier, options));
        }
        continue;
      }
      if (options.ignoreUnknown) {
        continue;
      }
      throw error;
    }
  }

  return columns;
};

const matchIdentifier = (
  columnNames: readonly string[],
  token: string,
  options: ColumnIdentifierOptions,
): number => {
  if (!isDigitString(token)) {
    const namedIndex = columnNames.indexOf(token);
    if (namedIndex !== -1) {
      return namedIndex;
    }
  }

  const normalized = normalizeIntegerText(token);
  if (normalized === undefined) {
    throw columnNameError(columnNames, token, options);
  }

  return matchNumericIdentifier(columnNames, BigInt(normalized), options);
};

const matchNumericIdentifier = (
  columnNames: readonly string[],
  numeric: bigint,
  options: ColumnIdentifierOptions,
): number => {
  const index = numberToIndex(numeric, options.zero, options.columnOffset);
  if (index < 0n || index >= BigInt(columnNames.length)) {
    throw columnIndexError(columnNames, numeric, options);
  }
  return Number(index);
};

const parseRange = (
  token: string,
  columnCount: number,
  excluded = false,
): Iterable<bigint> | undefined => {
  const separator = token.includes(':') ? ':' : token.includes('-') ? '-' : undefined;
  if (!separator) {
    return undefined;
  }

  const [rawStart, rawEnd] = splitOnce(token, separator);
  const startText = rawStart === '' ? '1' : normalizeIntegerText(rawStart);
  const endText = rawEnd === '' ? undefined : normalizeIntegerText(rawEnd);
  if (startText === undefined || (rawEnd !== '' && endText === undefined)) {
    throw new ColumnIdentifierError(
      'Invalid range %s. Ranges must be two integers separated by a - or : character.',
    );
  }
  const start = BigInt(startText);
  const end =
    endText === undefined ? BigInt(excluded ? columnCount : columnCount + 1) : BigInt(endText) + 1n;
  return integerRange(start, end);
};

const splitOnce = (value: string, separator: string): [string, string] => {
  const index = value.indexOf(separator);
  return [value.slice(0, index), value.slice(index + separator.length)];
};

function* integerRange(start: bigint, end: bigint): IterableIterator<bigint> {
  for (let value = start; value < end; value += 1n) {
    yield value;
  }
}

const numberToIndex = (value: bigint, zero = false, columnOffset?: number): bigint => {
  return value - BigInt(columnOffset ?? (zero ? 0 : 1));
};

const columnNameError = (
  columnNames: readonly string[],
  token: string,
  options: ColumnIdentifierOptions,
): ColumnIdentifierError => {
  return new ColumnIdentifierError(
    `Column '${token}' is invalid. It is neither an integer nor a column name. Column names are: ${formatColumnNames(columnNames, options)}${delimiterHint(columnNames)}`,
  );
};

/** A single name with another delimiter inside usually means the file was split with the wrong one. */
const delimiterHint = (columnNames: readonly string[]): string => {
  const [name] = columnNames;
  if (name === undefined || columnNames.length > 1) return '';
  const delimiter = [';', '\t', '|', ','].find((character) => name.includes(character));
  if (delimiter === undefined) return '';
  return `. The file may use another delimiter; try ${delimiter === '\t' ? '--tabs' : `-d '${delimiter}'`}`;
};

const columnIndexError = (
  columnNames: readonly string[],
  value: bigint,
  options: ColumnIdentifierOptions,
): ColumnIdentifierError => {
  const offset = BigInt(options.columnOffset ?? (options.zero ? 0 : 1));
  if (value - offset < 0n) {
    return new ColumnIdentifierError(`Column ${value} is invalid. Columns are 1-based.`);
  }

  return new ColumnIdentifierError(
    `Column ${value} is invalid. The last column is '${columnNames.at(-1) ?? ''}' at index ${BigInt(columnNames.length - 1) + offset}.`,
  );
};

const formatColumnNames = (
  columnNames: readonly string[],
  options: ColumnIdentifierOptions,
): string => {
  const names = columnNames.map(stringRepr).join(', ');
  return columnNames.length === 1 && (options.defaultHeaders || options.tupleColumnNames)
    ? `${names},`
    : names;
};
