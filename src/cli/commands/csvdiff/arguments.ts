import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions } from '@cli/options';
import { usageError } from '@cli/usage-error';

type CsvdiffArgs = {
  columns?: string;
  exitCode?: boolean;
  snifflimit: number;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvdiff key columns, exit-status mode, and common CSV options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvdiffArgs>} Parsed configuration with exactly two input paths.
 * @throws {CliError} When option syntax is invalid or the number of files is not two.
 */
export const parseCsvdiffArgs = async (argv: string[]): Promise<CsvdiffArgs> => {
  const args = await parseCommandArgs<CsvdiffArgs>('simple-csv-diff', argv, (parser) =>
    addCommonOptions(parser).option('snifflimit', { alias: 'y', type: 'number', default: 1024 }),
  );
  if (args._.length !== 2)
    throw usageError('simple-csv-diff', 'Two input files are required: BEFORE and AFTER.');
  if (args._.every((path) => path === '-'))
    throw usageError('simple-csv-diff', 'Only one of the input files can be standard input.');
  return args;
};
