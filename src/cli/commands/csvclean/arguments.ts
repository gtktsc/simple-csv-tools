import { parseCommandArgs, type PositionalArgs } from '@cli/commands/helpers';
import { addCommonOptions, type CommonOptions, lastOptionValue } from '@cli/options';

type CsvcleanArgs = {
  lengthMismatch?: boolean;
  emptyColumns?: boolean;
  enableAllChecks?: boolean;
  omitErrorRows?: boolean;
  label?: string;
  headerNormalizeSpace?: boolean;
  joinShortRows?: boolean;
  separator?: string;
  fillShortRows?: boolean;
  fillvalue?: string;
} & CommonOptions &
  PositionalArgs;

/**
 * Parses csvclean arguments and collapses repeatable scalar options to their last value.
 *
 * @param {string[]} argv - Raw command arguments.
 * @returns {Promise<CsvcleanArgs>} Validated cleaning and common CSV options.
 * @throws {CliError} When argparse-compatible validation fails.
 */
export const parseCsvcleanArgs = async (argv: string[]): Promise<CsvcleanArgs> => {
  const args = await parseCommandArgs<CsvcleanArgs>(
    'simple-csv-clean',
    normalizeLabelDash(argv),
    (parser) =>
      addCommonOptions(parser)
        .option('length-mismatch', { type: 'boolean', default: false })
        .option('empty-columns', { type: 'boolean', default: false })
        .option('enable-all-checks', { alias: 'a', type: 'boolean', default: false })
        .option('omit-error-rows', { type: 'boolean', default: false })
        .option('label', { type: 'string' })
        .option('header-normalize-space', { type: 'boolean', default: false })
        .option('join-short-rows', { type: 'boolean', default: false })
        .option('separator', { type: 'string' })
        .option('fill-short-rows', { type: 'boolean', default: false })
        .option('fillvalue', { type: 'string' }),
    argv,
  );
  return {
    ...args,
    encoding: lastOptionValue(args.encoding),
    quoting: lastOptionValue(args.quoting),
    label: lastOptionValue(args.label),
    separator: lastOptionValue(args.separator),
    fillvalue: lastOptionValue(args.fillvalue),
  };
};

const normalizeLabelDash = (argv: readonly string[]): string[] => {
  const normalized: string[] = [];
  let optionsEnabled = true;
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === '--') {
      optionsEnabled = false;
      normalized.push(value);
    } else if (optionsEnabled && value === '--label' && argv[index + 1] === '-') {
      normalized.push('--label=-');
      index += 1;
    } else {
      normalized.push(value);
    }
  }
  return normalized;
};
