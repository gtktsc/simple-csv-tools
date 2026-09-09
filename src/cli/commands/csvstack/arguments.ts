import { parseCommandArgs } from '@cli/commands/helpers';
import { addCommonOptions } from '@cli/options';
import type { CsvstackArgs } from '@csv-types/csvstack';

/**
 * Parses legacy csvstack options with shared dialect behavior.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvstackArgs>} Validated option values.
 */
export const parseCsvstackArgs = (argv: string[]): Promise<CsvstackArgs> => {
  return parseCommandArgs<CsvstackArgs>('simple-csv-stack', argv, (parser) =>
    addCommonOptions(parser)
      .option('groups', { alias: 'g', type: 'string' })
      .option('group-name', { alias: 'n', type: 'string', default: 'group' })
      .option('filenames', { type: 'boolean', default: false }),
  );
};
