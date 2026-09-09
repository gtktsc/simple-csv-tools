/** Controls which cell strings inference treats as null. */
export type NullOptions = {
  /** Keeps blank strings as values instead of applying default null tokens. */
  blanks?: boolean;
  /** Replaces default tokens with caller-provided case-insensitive values. */
  nullValues?: string[];
};
