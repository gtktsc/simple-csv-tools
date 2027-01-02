import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions } from '@cli/options';

type CsvsortArgs = {
  names?: boolean;
  columns?: string;
  reverse?: boolean;
  descending?: string;
  ignoreCase?: boolean;
  sniffLimit?: number;
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvsort column, direction, comparison, and inference options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvsortArgs>} Argparse-compatible sort configuration.
 * @throws {CliError} When option syntax or arity is invalid.
 */
export const parseCsvsortArgs = (argv: string[]): Promise<CsvsortArgs> =>
  parseCommandArgs<CsvsortArgs>('simple-csv-sort', argv, (parser) =>
    addCommonOptions(parser)
      .option('names', { alias: 'n', type: 'boolean', default: false })
      .option('columns', { alias: 'c', type: 'string' })
      .option('reverse', { alias: 'r', type: 'boolean', default: false })
      .option('descending', { type: 'string' })
      .option('ignore-case', { alias: 'i', type: 'boolean', default: false })
      .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
  );
