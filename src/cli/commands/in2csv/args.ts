import { parseCommandArgs } from '@cli/commands/helpers';
import { normalizeIn2csvArgv } from '@cli/commands/in2csv/dispatch';
import { addCommonOptions } from '@cli/options';
import type { In2csvArgs } from '@csv-types/in2csv';

/**
 * Parses in2csv options after normalizing argparse-sensitive sheet syntax.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<In2csvArgs>} Validated conversion options.
 */
export const parseIn2csvArgs = (argv: string[]): Promise<In2csvArgs> => {
  return parseCommandArgs<In2csvArgs>(
    'simple-csv-in2csv',
    normalizeIn2csvArgv(argv),
    (parser) =>
      addCommonOptions(parser)
        .option('format', { alias: 'f', type: 'string' })
        .option('schema', { alias: 's', type: 'string' })
        .option('key', { alias: 'k', type: 'string' })
        .option('names', { alias: 'n', type: 'boolean', default: false })
        .option('sheet', { type: 'string' })
        .option('write-sheets', { type: 'string' })
        .option('use-sheet-names', { type: 'boolean', default: false })
        .option('reset-dimensions', { type: 'boolean' })
        .option('encoding-xls', { type: 'string' })
        .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
        .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
    argv,
  );
};
