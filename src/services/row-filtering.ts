import type {
  FilteringCSVMatchOptions,
  FilteringCSVPattern,
  FilteringCSVPatternKey,
  FilteringCSVPatterns,
  FilteringCSVPredicate,
  FilteringCSVReaderOptions,
  IndexedFilteringCSVPredicate,
} from '@csv-types/grep';
import { ColumnIdentifierError } from '@services/columns';

export { ColumnIdentifierError } from '@services/columns';
export type {
  FilteringCSVMatchOptions,
  FilteringCSVPattern,
  FilteringCSVPatternKey,
  FilteringCSVPatterns,
  FilteringCSVPredicate,
  FilteringCSVReaderOptions,
  IndexedFilteringCSVPredicate,
} from '@csv-types/grep';

/**
 * Test one row against indexed cell predicates using this package's all/any and
 * inverse semantics. Missing positive indices are tested as blank strings.
 * @param {readonly string[]} row - Cell values to test.
 * @param {Iterable<IndexedFilteringCSVPredicate>} patterns - Predicates paired with resolved column indices.
 * @param {FilteringCSVMatchOptions} options - Combination and inversion behavior.
 * @returns {boolean} Whether the row satisfies the configured match semantics.
 */
export const rowMatchesPatterns = (
  row: readonly string[],
  patterns: Iterable<IndexedFilteringCSVPredicate>,
  options: FilteringCSVMatchOptions = {},
): boolean => {
  const anyMatch = options.anyMatch ?? false;
  const inverse = options.inverse ?? false;

  for (const [index, predicate] of patterns) {
    const result = predicate(valueAtIndex(row, index));
    if (typeof result !== 'boolean') {
      throw new TypeError('FilteringCSVPredicate must return a boolean');
    }
    if (anyMatch ? result : !result) {
      return anyMatch ? !inverse : inverse;
    }
  }

  return anyMatch ? inverse : !inverse;
};

/**
 * Provides a one-shot row filter.
 * Treats the first row as a header and yields it unchanged by default.
 */
export class FilteringCSVReader implements IterableIterator<readonly string[]> {
  public readonly columnNames: readonly string[] | undefined;
  public readonly header: boolean;
  public readonly anyMatch: boolean;
  public readonly inverse: boolean;

  readonly #reader: Iterator<readonly string[]>;
  readonly #patterns: ReadonlyArray<IndexedFilteringCSVPredicate>;
  #returnedHeader = false;
  #done = false;

  /**
   * Create a one-shot filtering iterator.
   * @param {Iterable<readonly string[]>} reader - Source rows, optionally beginning with headers.
   * @param {FilteringCSVPatterns} patterns - Ordered or column-keyed cell predicates.
   * @param {FilteringCSVReaderOptions} options - Header, combination, and inversion behavior.
   */
  public constructor(
    reader: Iterable<readonly string[]>,
    patterns: FilteringCSVPatterns,
    options: FilteringCSVReaderOptions = {},
  ) {
    this.#reader = reader[Symbol.iterator]();
    this.header = options.header ?? true;
    this.anyMatch = options.anyMatch ?? false;
    this.inverse = options.inverse ?? false;

    if (this.header) {
      const header = this.#reader.next();
      this.columnNames = header.done ? undefined : header.value;
    }

    this.#patterns = standardizePatterns(this.columnNames, patterns);
  }

  /**
   * Return this reader as its own iterator.
   * @returns {this} This one-shot iterator.
   */
  public [Symbol.iterator](): this {
    return this;
  }

  /**
   * Read until the next matching row or source completion.
   * @returns {IteratorResult<readonly string[]>} Next matching row or completion result.
   */
  public next(): IteratorResult<readonly string[]> {
    if (this.#done) {
      return { done: true, value: undefined };
    }
    if (this.columnNames && this.columnNames.length > 0 && !this.#returnedHeader) {
      this.#returnedHeader = true;
      return { done: false, value: this.columnNames };
    }

    for (;;) {
      const next = this.#reader.next();
      if (next.done) {
        this.#done = true;
        return next;
      }
      try {
        if (this.testRow(next.value)) {
          return next;
        }
      } catch (error) {
        this.#done = true;
        this.#reader.return?.();
        throw error;
      }
    }
  }

  /**
   * Close the source iterator early.
   * @param {unknown} [value] - Optional completion value forwarded to the source.
   * @returns {IteratorResult<readonly string[]>} Source completion result.
   */
  public return(value?: unknown): IteratorResult<readonly string[]> {
    this.#done = true;
    this.#returnedHeader = true;
    return this.#reader.return?.(value) ?? { done: true, value };
  }

  /**
   * Forward an error into the source iterator and close this reader.
   * @param {unknown} [error] - Error forwarded to the source iterator.
   * @returns {IteratorResult<readonly string[]>} Source iterator result when it handles the error.
   */
  public throw(error?: unknown): IteratorResult<readonly string[]> {
    this.#done = true;
    this.#returnedHeader = true;
    if (this.#reader.throw) {
      return this.#reader.throw(error);
    }
    this.#reader.return?.();
    throw error;
  }

  /**
   * Test one row with this reader's resolved predicates.
   * @param {readonly string[]} row - Cell values to test.
   * @returns {boolean} Whether the row should be yielded.
   */
  public testRow(row: readonly string[]): boolean {
    return rowMatchesPatterns(row, this.#patterns, {
      anyMatch: this.anyMatch,
      inverse: this.inverse,
    });
  }
}

const standardizePatterns = (
  columnNames: readonly string[] | undefined,
  patterns: FilteringCSVPatterns,
): ReadonlyArray<IndexedFilteringCSVPredicate> => {
  if (isPatternSequence(patterns)) {
    return patterns.map((pattern, index) => [index, patternAsPredicate(pattern)] as const);
  }

  const standardized: Array<readonly [FilteringCSVPatternKey, FilteringCSVPredicate]> = [];
  for (const [key, pattern] of patterns) {
    if (pattern) {
      standardized.push([key, patternAsPredicate(pattern)]);
    }
  }
  if (!columnNames || columnNames.length === 0) {
    return standardized.map(([key, predicate]) => [numericPatternKey(key), predicate]);
  }

  const originalKeys = new Set(standardized.map(([key]) => key));
  return standardized.map(([key, predicate]) => {
    const index = typeof key === 'string' ? columnNames.indexOf(key) : -1;
    if (index === -1) {
      return [numericPatternKey(key), predicate] as const;
    }
    if (originalKeys.has(index)) {
      throw new ColumnIdentifierError(
        `Column ${String(key)} has index ${String(index)} which already has a pattern.`,
      );
    }
    return [index, predicate] as const;
  });
};

const isPatternSequence = (
  patterns: FilteringCSVPatterns,
): patterns is readonly FilteringCSVPattern[] => {
  return Array.isArray(patterns);
};

const patternAsPredicate = (pattern: FilteringCSVPattern): FilteringCSVPredicate => {
  if (typeof pattern === 'function') {
    return pattern;
  }
  if (pattern instanceof RegExp) {
    return (value) => {
      pattern.lastIndex = 0;
      try {
        return pattern.test(value);
      } finally {
        pattern.lastIndex = 0;
      }
    };
  }
  return (value) => value.includes(pattern);
};

const valueAtIndex = (row: readonly string[], index: number): string => {
  if (!Number.isInteger(index)) {
    throw new TypeError('row indices must be integers');
  }
  const resolvedIndex = index < 0 ? row.length + index : index;
  return row[resolvedIndex] ?? '';
};

const numericPatternKey = (key: FilteringCSVPatternKey): number => {
  return typeof key === 'number' ? key : Number.NaN;
};
