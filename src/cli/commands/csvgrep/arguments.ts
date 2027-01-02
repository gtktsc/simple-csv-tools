import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions } from '@cli/options';

type CsvgrepArgs = {
  names?: boolean;
  columns?: string;
  match?: string | string[];
  regex?: string | string[];
  file?: string | string[];
  ignoreCase?: boolean;
  invertMatch?: boolean;
  anyMatch?: boolean;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvgrep column selection, matcher mode, and common CSV options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvgrepArgs>} Argparse-compatible matching configuration.
 * @throws {CliError} When option syntax, choices, or arity are invalid.
 */
export const parseCsvgrepArgs = (argv: string[]): Promise<CsvgrepArgs> => {
  return parseCommandArgs<CsvgrepArgs>('simple-csv-grep', argv, (parser) =>
    addCommonOptions(parser)
      .usage('Usage: $0 [options] [FILE]')
      .option('names', { alias: 'n', type: 'boolean', default: false })
      .option('columns', { alias: 'c', type: 'string' })
      .option('match', { alias: 'm', type: 'string' })
      .option('regex', { alias: 'r', type: 'string' })
      .option('file', { alias: 'f', type: 'string' })
      .option('invert-match', { alias: 'i', type: 'boolean', default: false })
      .option('any-match', { alias: 'a', type: 'boolean', default: false }),
  );
};
