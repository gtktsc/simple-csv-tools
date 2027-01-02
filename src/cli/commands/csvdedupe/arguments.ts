import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions } from '@cli/options';

type CsvdedupeArgs = {
  columns?: string;
  keep: 'first' | 'last';
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvdedupe key columns, kept row, and common CSV options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvdedupeArgs>} Parsed configuration.
 * @throws {CliError} When option syntax, choices, or arity are invalid.
 */
export const parseCsvdedupeArgs = (argv: string[]): Promise<CsvdedupeArgs> =>
  parseCommandArgs<CsvdedupeArgs>('simple-csv-dedupe', argv, (parser) =>
    addCommonOptions(parser).option('keep', { type: 'string', default: 'first' }),
  );
