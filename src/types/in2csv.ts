import type { CommonOptions, PositionalArgs } from '@csv-types/cli';

/** Parsed arguments for the input-to-CSV command. */
export type In2csvArgs = {
  /** Explicit input format. */
  format?: string;
  /** Fixed-width schema path. */
  schema?: string;
  /** JSON object selector. */
  key?: string;
  /** Whether workbook sheet names are listed. */
  names?: boolean;
  /** Selected workbook sheet. */
  sheet?: string;
  /** Directory receiving separate sheet outputs. */
  writeSheets?: string;
  /** Whether workbook sheet names become filenames. */
  useSheetNames?: boolean;
  /** Whether worksheet dimensions are recalculated. */
  resetDimensions?: boolean;
  /** Legacy XLS text encoding. */
  encodingXls?: string;
  /** Delimiter sniff limit. */
  sniffLimit?: number;
  /** Whether value inference is disabled. */
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;
