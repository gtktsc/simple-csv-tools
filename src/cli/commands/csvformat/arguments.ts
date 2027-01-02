import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions, lastOptionValue } from '@cli/options';

type CsvformatArgs = {
  skipHeader?: boolean;
  outDelimiter?: string;
  outTabs?: boolean;
  outAsv?: boolean;
  outQuotechar?: string;
  outQuoting?: number;
  outNoDoublequote?: boolean;
  outEscapechar?: string;
  outLineterminator?: string;
  escapeFormulas?: boolean;
  transpose?: boolean;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvformat reader, writer, and numeric quoting options.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvformatArgs>} Argparse-compatible formatting configuration.
 * @throws {CliError} When option syntax, choices, or arity are invalid.
 */
export const parseCsvformatArgs = (argv: string[]): Promise<CsvformatArgs> =>
  parseCommandArgs<CsvformatArgs>('simple-csv-format', argv, (parser) =>
    addCommonOptions(parser)
      .option('skip-header', { alias: 'E', type: 'boolean', default: false })
      .option('out-delimiter', { alias: 'D', type: 'string' })
      .option('out-tabs', { alias: 'T', type: 'boolean', default: false })
      .option('out-asv', { alias: 'A', type: 'boolean', default: false })
      .option('out-quotechar', { alias: 'Q', type: 'string' })
      .option('out-quoting', { alias: 'U', type: 'number', choices: [0, 1, 2, 3, 4, 5] })
      .option('out-no-doublequote', { alias: 'B', type: 'boolean', default: false })
      .option('out-escapechar', { alias: 'P', type: 'string' })
      .option('out-lineterminator', { alias: 'M', type: 'string' }),
  ).then((args) => ({
    ...args,
    skipHeader: lastOptionValue(args.skipHeader),
    outDelimiter: emptyAsUndefined(lastOptionValue(args.outDelimiter)),
    outTabs: lastOptionValue(args.outTabs),
    outAsv: lastOptionValue(args.outAsv),
    outQuotechar: lastOptionValue(args.outQuotechar),
    outQuoting: lastOptionValue(args.outQuoting),
    outNoDoublequote: lastOptionValue(args.outNoDoublequote),
    outEscapechar: lastOptionValue(args.outEscapechar),
    outLineterminator: emptyAsUndefined(lastOptionValue(args.outLineterminator)),
  }));

const emptyAsUndefined = (value: string | undefined): string | undefined =>
  value === '' ? undefined : value;
