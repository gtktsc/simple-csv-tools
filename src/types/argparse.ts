/** Number of values consumed by an argparse option. */
export type OptionArity =
  | {
      /** Fixed-arity option marker. */
      kind: 'fixed';
      /** Required value count. */
      count: number;
    }
  | {
      /** One-or-more option marker. */
      kind: 'plus';
    };

/** Scalar accepted by an argparse choice. */
export type ArgparseChoice = string | number;

/** Parsed option metadata used by CLI argument normalization. */
export type ArgparseOptionInfo = {
  /** Command usage line. */
  usage: string;
  /** Maximum positional argument count. */
  maxPositionals: number;
  /** Accepted option spellings. */
  allowed: Set<string>;
  /** Options added after 1.0, which must not make an older abbreviation ambiguous. */
  later: Set<string>;
  /** Display spelling for each normalized option. */
  displays: Map<string, string>;
  /** Options that consume values and their constraints. */
  valueOptions: Map<
    string,
    {
      /** User-facing option spelling. */
      display: string;
      /** Number of consumed values. */
      arity: OptionArity;
      /** Allowed values, when constrained. */
      choices?: ArgparseChoice[];
      /** Additional scalar validation. */
      valueKind?: 'int';
    }
  >;
};
