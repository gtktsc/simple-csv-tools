/** Predicate used to filter one CSV cell. */
export type FilteringCSVPredicate = (value: string) => boolean;

/** String, regular expression, or predicate used to filter a CSV cell. */
export type FilteringCSVPattern = string | RegExp | FilteringCSVPredicate;

/** Column name or numeric position used by a filtering pattern. */
export type FilteringCSVPatternKey = string | number;

/** Ordered patterns or patterns keyed by column. */
export type FilteringCSVPatterns =
  | readonly FilteringCSVPattern[]
  | ReadonlyMap<FilteringCSVPatternKey, FilteringCSVPattern | null | undefined>;

/** Options for filtering an iterable of CSV rows. */
export type FilteringCSVReaderOptions = {
  /** Yield the first row unchanged as a header. */
  readonly header?: boolean;
  /** Match when any predicate succeeds instead of requiring all predicates. */
  readonly anyMatch?: boolean;
  /** Invert the final match decision. */
  readonly inverse?: boolean;
};

/** Options for testing one CSV row. */
export type FilteringCSVMatchOptions = {
  /** Match when any predicate succeeds instead of requiring all predicates. */
  readonly anyMatch?: boolean;
  /** Invert the final match decision. */
  readonly inverse?: boolean;
};

/** Predicate paired with its resolved column index. */
export type IndexedFilteringCSVPredicate = readonly [
  index: number,
  predicate: FilteringCSVPredicate,
];
