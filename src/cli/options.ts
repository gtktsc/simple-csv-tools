import type { CommonOptions } from '@csv-types/cli';
import type { NullOptions } from '@helpers/nulls';

import type { Argv } from 'yargs';

export type { CommonOptions } from '@csv-types/cli';

/**
 * Selects the final value when yargs represents a repeatable option as an array.
 *
 * @template T
 * @param {T | T[] | undefined} value - Scalar, repeated values, or absence.
 * @returns {T | undefined} Last supplied value or the scalar itself.
 */
export const lastOptionValue = <T>(value: T | T[] | undefined): T | undefined => {
  return Array.isArray(value) ? value.at(-1) : value;
};

/**
 * Adds shared dialect, typing, encoding, and display options to a parser.
 *
 * @template T
 * @param {Argv<T>} parser - Command-specific yargs parser.
 * @returns {Argv<T & CommonOptions>} Parser extended with normalized common options.
 */
export const addCommonOptions = <T>(parser: Argv<T>): Argv<T & CommonOptions> => {
  return parser
    .option('delimiter', {
      alias: 'd',
      type: 'string',
      describe: 'Delimiting character of the input CSV file.',
    })
    .option('tabs', {
      alias: 't',
      type: 'boolean',
      default: false,
      describe: 'Specify that the input CSV file is delimited with tabs.',
    })
    .option('quotechar', {
      alias: 'q',
      type: 'string',
      describe: 'Character used to quote strings in the input CSV file.',
    })
    .option('quoting', {
      alias: 'u',
      type: 'number',
      choices: [0, 1, 2, 3, 4, 5],
      describe: 'Quoting style used in the input CSV file.',
    })
    .option('no-doublequote', {
      alias: 'b',
      type: 'boolean',
      default: false,
      describe: 'Whether or not double quotes are doubled in the input CSV file.',
    })
    .option('escapechar', {
      alias: 'p',
      type: 'string',
      describe: 'Character used to escape the delimiter in the input CSV file.',
    })
    .option('maxfieldsize', {
      alias: 'z',
      type: 'number',
      describe: 'Maximum length of a single field in the input CSV file.',
    })
    .option('encoding', {
      alias: 'e',
      type: 'string',
      describe: 'Specify the encoding of the input CSV file.',
    })
    .option('locale', {
      alias: 'L',
      type: 'string',
      describe: 'Specify the locale of any formatted numbers.',
    })
    .option('no-header-row', {
      alias: 'H',
      type: 'boolean',
      default: false,
      describe: 'Specify that the input CSV file has no header row.',
    })
    .option('skip-lines', {
      alias: 'K',
      type: 'number',
      default: 0,
      describe: 'Specify the number of initial lines to skip before the header row.',
    })
    .option('verbose', {
      alias: 'v',
      type: 'boolean',
      default: false,
      describe: 'Print detailed tracebacks when errors occur.',
    })
    .option('linenumbers', {
      alias: 'l',
      type: 'boolean',
      default: false,
      describe: 'Insert a column of line numbers at the front of the output.',
    })
    .option('add-bom', {
      type: 'boolean',
      default: false,
      describe: 'Add a UTF-8 BOM to the output.',
    })
    .option('zero', {
      type: 'boolean',
      default: false,
      describe: 'Use zero-based column numbering.',
    })
    .option('skipinitialspace', {
      alias: 'S',
      type: 'boolean',
      default: false,
      describe: 'Ignore whitespace immediately following the delimiter.',
    })
    .option('blanks', {
      type: 'boolean',
      default: false,
      describe: 'Do not convert common null-like values to NULL.',
    })
    .option('null-value', {
      type: 'string',
      array: true,
      describe: 'Convert this value to NULL.',
    })
    .option('date-format', {
      type: 'string',
      describe: 'Specify a strptime date format string.',
    })
    .option('datetime-format', {
      type: 'string',
      describe: 'Specify a strptime datetime format string.',
    })
    .option('no-leading-zeroes', {
      type: 'boolean',
      default: false,
      describe: 'Do not convert numeric values with leading zeroes to numbers.',
    });
};

/**
 * Maps parsed common CLI values to the CSV reader dialect contract.
 *
 * Repeated scalar options use their last occurrence, matching argparse.
 *
 * @param {CommonOptions} options - Parsed common command options.
 * @returns {object} Effective reader dialect with camel-case service names.
 */
export const commonDialect = (
  options: CommonOptions,
): {
  delimiter?: string;
  tabs?: boolean;
  quotechar?: string;
  escapechar?: string;
  quoting?: number;
  noDoublequote?: boolean;
  skipInitialSpace?: boolean;
  skipLines?: number;
  noHeaderRow?: boolean;
  maxfieldsize?: number;
  snifflimit?: number;
  sniffLimit?: number;
  sniffBeforeSkipLines?: boolean;
  stdinTextMode?: boolean;
} => {
  const skipInitialSpace =
    lastOptionValue(options.skipInitialSpace) ?? lastOptionValue(options.skipinitialspace);
  return {
    delimiter: lastOptionValue(options.delimiter),
    tabs: lastOptionValue(options.tabs),
    quotechar: lastOptionValue(options.quotechar),
    escapechar: lastOptionValue(options.escapechar),
    quoting: lastOptionValue(options.quoting),
    noDoublequote: lastOptionValue(options.noDoublequote),
    skipInitialSpace,
    skipLines: lastOptionValue(options.skipLines),
    noHeaderRow: lastOptionValue(options.noHeaderRow),
    maxfieldsize: lastOptionValue(options.maxfieldsize),
    snifflimit: lastOptionValue(options.snifflimit) ?? lastOptionValue(options.sniffLimit),
    sniffBeforeSkipLines: lastOptionValue(options.sniffBeforeSkipLines),
    stdinTextMode: lastOptionValue(options.stdinTextMode),
  };
};

/**
 * Maps parsed blank and null-token flags to typed null inference.
 *
 * @param {CommonOptions} options - Parsed common command options.
 * @returns {NullOptions} Null-like value policy.
 */
export const commonNullOptions = (options: CommonOptions): NullOptions => {
  return {
    blanks: lastOptionValue(options.blanks),
    nullValues: options.nullValue,
  };
};

/**
 * Maps common typing flags to locale, date, numeric, and null inference settings.
 *
 * @param {CommonOptions} options - Parsed common command options.
 * @returns {NullOptions & { locale?: string; dateFormat?: string; datetimeFormat?: string; noLeadingZeroes?: boolean }} Effective inference policy.
 */
export const commonInferenceOptions = (
  options: CommonOptions,
): NullOptions & {
  locale?: string;
  dateFormat?: string;
  datetimeFormat?: string;
  noLeadingZeroes?: boolean;
} => {
  return {
    ...commonNullOptions(options),
    locale: lastOptionValue(options.locale),
    dateFormat: lastOptionValue(options.dateFormat),
    datetimeFormat: lastOptionValue(options.datetimeFormat),
    noLeadingZeroes: lastOptionValue(options.noLeadingZeroes),
  };
};
