import type { CliResult } from '@cli/run';
import type { CsvstatArgs } from '@csv-types/csvstat';

/**
 * Rejects conflicting scalar, structured-output, and count operations.
 *
 * @param {CsvstatArgs} args - Parsed csvstat options.
 * @returns {CliResult | undefined} Usage failure, or undefined when compatible.
 */
export const validateCsvstatArgs = (args: CsvstatArgs): CliResult | undefined => {
  const operations = [
    args.type,
    args.nulls,
    args.nonNulls,
    args.unique,
    args.min,
    args.max,
    args.sum,
    args.mean,
    args.median,
    args.stdev,
    args.len,
    args.maxPrecision,
    args.freq,
  ].filter(Boolean).length;

  if (operations > 1) {
    return csvstatArgError('Only one operation argument may be specified (--mean, --median, etc).');
  }
  if (operations > 0 && args.csv) {
    return csvstatArgError(
      'You may not specify --csv and an operation (--mean, --median, etc) at the same time.',
    );
  }
  if (operations > 0 && args.json) {
    return csvstatArgError(
      'You may not specify --json and an operation (--mean, --median, etc) at the same time.',
    );
  }
  if (operations > 0 && args.count) {
    return csvstatArgError(
      'You may not specify --count and an operation (--mean, --median, etc) at the same time.',
    );
  }

  return undefined;
};

const csvstatArgError = (message: string): CliResult => {
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${csvstatUsage()}\ncsvstat: error: ${message}\n`,
  };
};

const csvstatUsage = (): string => {
  return `usage: csvstat [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
               [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-L LOCALE]
               [-S] [--blanks] [--null-value NULL_VALUES [NULL_VALUES ...]]
               [--date-format DATE_FORMAT] [--datetime-format DATETIME_FORMAT]
               [--no-leading-zeroes] [-H] [-K SKIP_LINES] [-v] [-l]
               [--add-bom] [--zero] [-V] [--csv] [--json] [-i INDENT] [-n]
               [-c COLUMNS] [--type] [--nulls] [--non-nulls] [--unique]
               [--min] [--max] [--sum] [--mean] [--median] [--stdev] [--len]
               [--max-precision] [--freq] [--freq-count FREQ_COUNT] [--count]
               [--decimal-format DECIMAL_FORMAT] [-G] [-y SNIFF_LIMIT] [-I]
               [FILE]`;
};
