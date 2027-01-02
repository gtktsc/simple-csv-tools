import { usageTextForCommand } from '@cli/help';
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
    stderr: `${usageTextForCommand('simple-csv-stat')}\nsimple-csv-stat: error: ${message}\n`,
  };
};
