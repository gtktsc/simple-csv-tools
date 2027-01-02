import { usageTextForCommand } from '@cli/help';
import type { CliResult } from '@cli/run';

/**
 * Builds an argparse-compatible in2csv usage failure.
 *
 * @param {string} message - Specific option validation failure.
 * @returns {CliResult} Usage text with exit code two.
 */
export const in2csvArgError = (message: string): CliResult => {
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${usageTextForCommand('simple-csv-in2csv')}\nsimple-csv-in2csv: error: ${message}\n`,
  };
};
