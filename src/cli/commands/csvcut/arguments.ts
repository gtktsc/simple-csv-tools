import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions } from '@cli/options';

type CsvcutArgs = {
  names?: boolean;
  columns?: string;
  'not-columns'?: string;
  deleteEmptyRows?: boolean;
  rename?: string[];
  offset?: number;
  limit?: number;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvcut projection, row-filter, and common CSV options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvcutArgs>} Argparse-compatible csvcut configuration.
 * @throws {CliError} When option syntax or arity is invalid.
 */
export const parseCsvcutArgs = (argv: string[]): Promise<CsvcutArgs> => {
  return parseCommandArgs<CsvcutArgs>('simple-csv-cut', argv, (parser) =>
    addCommonOptions(parser)
      .usage('Usage: $0 [options] [FILE]')
      .option('names', { alias: 'n', type: 'boolean', default: false })
      .option('columns', { alias: 'c', type: 'string' })
      .option('not-columns', { alias: 'C', type: 'string' })
      .option('delete-empty-rows', { alias: 'x', type: 'boolean', default: false }),
  );
};
