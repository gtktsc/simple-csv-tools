import type { RowCheckerOptions } from '@csv-types/cleanup';
import { stringRepr } from '@helpers/value-repr';
import { normalizeSplitWhitespace } from '@helpers/whitespace';

export type { RowCheckerOptions } from '@csv-types/cleanup';

/** A row-level issue reported while checking CSV data. */
export class CleanupError {
  /**
   * Create one cleanup issue.
   * @param {number} lineNumber - Input line containing the issue.
   * @param {string[]} row - Original row values.
   * @param {string} msg - Human-readable issue text.
   */
  public constructor(
    public readonly lineNumber: number,
    public readonly row: string[],
    public readonly msg: string,
  ) {}

  /**
   * Expose issue text through the standard Error-like property.
   * @returns {string} Human-readable issue text.
   */
  public get message(): string {
    return this.msg;
  }
}

/**
 * Joins each row boundary by combining the previous last cell with the next first cell.
 * @param {Iterable<readonly string[]>} rows - Consecutive rows to merge.
 * @param {string} separator - Text inserted between joined cells.
 * @returns {string[]} Merged row values.
 */
export const joinRows = (rows: Iterable<readonly string[]>, separator: string): string[] => {
  const source = [...rows];
  const first = source[0];
  if (first === undefined) {
    throw new RangeError('joinRows requires at least one row');
  }

  const fixedRow = [...first];
  for (const candidate of source.slice(1)) {
    if (fixedRow.length === 0) {
      throw new RangeError('cannot join onto an empty first row');
    }

    const row = candidate.length === 0 ? [''] : candidate;
    const innerIndex = fixedRow.length - 1;
    fixedRow[innerIndex] = `${fixedRow[innerIndex]}${separator}${row[0]}`;
    fixedRow.push(...row.slice(1));
  }

  return fixedRow;
};

/**
 * Consume a header-first row iterable, yielding cleaned data rows and retaining
 * cleanup errors. Instances are one-shot.
 */
export class RowChecker {
  public readonly columnNames: string[];
  public readonly errors: CleanupError[] = [];

  readonly #reader: Iterator<readonly string[]>;
  readonly #options: Required<Omit<RowCheckerOptions, 'lineNumbers'>>;
  readonly #lineNumbers: Iterator<number> | undefined;

  /**
   * Create a one-shot row checker.
   * @param {Iterable<readonly string[]>} reader - Header-first input rows.
   * @param {RowCheckerOptions} options - Enabled checks and repair behavior.
   */
  public constructor(reader: Iterable<readonly string[]>, options: RowCheckerOptions = {}) {
    this.#reader = reader[Symbol.iterator]();
    this.#options = {
      lengthMismatch: options.lengthMismatch ?? false,
      emptyColumns: options.emptyColumns ?? false,
      headerNormalizeSpace: options.headerNormalizeSpace ?? false,
      joinShortRows: options.joinShortRows ?? false,
      separator: options.separator ?? '\n',
      fillShortRows: options.fillShortRows ?? false,
      fillValue: options.fillValue ?? null,
      zeroBased: options.zeroBased ?? false,
      omitErrorRows: options.omitErrorRows ?? false,
    };
    this.#lineNumbers = options.lineNumbers?.[Symbol.iterator]();

    const header = this.#reader.next();
    this.columnNames = header.done ? [] : [...header.value];
    if (this.#options.headerNormalizeSpace) {
      this.columnNames = this.columnNames.map(normalizeSplitWhitespace);
    }
  }

  /** Yield rows ready to write to CSV output. */
  public *checkedRows(): Generator<Array<string | null>> {
    const width = this.columnNames.length;
    let joinableRowErrors: CleanupError[] = [];
    let rowCount = 0;
    const emptyCounts = Array<number>(width).fill(0);

    for (let next = this.#reader.next(); !next.done; next = this.#reader.next()) {
      const originalRow = [...next.value];
      rowCount += 1;
      const lineNumber = this.#nextLineNumber(rowCount);
      const lengthError = new CleanupError(
        lineNumber,
        originalRow,
        `Expected ${width} columns, found ${originalRow.length} columns`,
      );

      const prepared = this.#prepareRow(originalRow, width, lengthError, joinableRowErrors);
      const row = prepared.row;
      joinableRowErrors = prepared.joinableErrors;

      if (this.#options.lengthMismatch && row.length !== width) {
        this.errors.push(lengthError);
      }

      if (this.#options.emptyColumns) countEmptyCells(row, emptyCounts, width);

      if (!this.#options.omitErrorRows || row.length === width) {
        yield row;
      }
    }

    this.#recordEmptyColumns(emptyCounts, rowCount, width);
  }

  #prepareRow(
    originalRow: string[],
    width: number,
    lengthError: CleanupError,
    joinableErrors: CleanupError[],
  ): { row: Array<string | null>; joinableErrors: CleanupError[] } {
    let row: Array<string | null> = [...originalRow];
    if (this.#options.fillShortRows && row.length < width) {
      row.push(...Array<string | null>(width - row.length).fill(this.#options.fillValue));
      return { row, joinableErrors };
    }
    if (!this.#options.joinShortRows) return { row, joinableErrors };
    if (row.length >= width) return { row, joinableErrors: [] };
    joinableErrors.push(lengthError);
    while (joinableErrors.length > 1) {
      const fixedRow = joinRows(
        joinableErrors.map((error) => error.row),
        this.#options.separator,
      );
      if (fixedRow.length < width) break;
      if (fixedRow.length === width) {
        row = fixedRow;
        if (this.#options.lengthMismatch)
          for (const fixed of joinableErrors) this.#removeError(fixed);
        return { row, joinableErrors: [] };
      }
      joinableErrors = joinableErrors.slice(1);
    }
    return { row, joinableErrors };
  }

  #recordEmptyColumns(emptyCounts: readonly number[], rowCount: number, width: number): void {
    if (this.#options.emptyColumns && rowCount > 0) {
      const emptyColumns = emptyCounts
        .map((count, index) => ({ count, index }))
        .filter(({ count }) => count === rowCount)
        .map(({ index }) => index);
      if (emptyColumns.length > 0) {
        const offset = this.#options.zeroBased ? 0 : 1;
        const names = emptyColumns
          .map((index) => stringRepr(this.columnNames[index] ?? ''))
          .join(', ');
        const positions = emptyColumns.map((index) => index + offset).join(',');
        this.errors.push(
          new CleanupError(
            1,
            Array<string>(width).fill(''),
            `Empty columns named ${names}! Try: simple-csv-cut -C ${positions}`,
          ),
        );
      }
    }
  }

  #nextLineNumber(rowCount: number): number {
    const next = this.#lineNumbers?.next();
    return next && !next.done ? next.value : rowCount;
  }

  #removeError(error: CleanupError): void {
    const index = this.errors.indexOf(error);
    if (index === -1) {
      throw new RangeError('list.remove(x): x not in list');
    }
    this.errors.splice(index, 1);
  }
}

const countEmptyCells = (
  row: readonly (string | null)[],
  counts: number[],
  width: number,
): void => {
  for (let column = 0; column < width; column += 1) {
    if (column >= row.length || row[column] === '') counts[column] = counts[column] + 1;
  }
};
