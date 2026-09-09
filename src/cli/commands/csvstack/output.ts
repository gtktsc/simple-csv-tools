import { basename } from 'node:path';

import { type CliResult } from '@cli/run';
import type { CsvstackArgs } from '@csv-types/csvstack';
import { stringifyCsv } from '@services/parsing/csv';

/**
 * Resolves positional inputs, representing absent paths as standard input.
 *
 * @param {CsvstackArgs} args - Parsed csvstack options.
 * @returns {Array<string | undefined>} Ordered input paths with a stdin sentinel.
 */
export const inputPaths = (args: CsvstackArgs): Array<string | undefined> => {
  const files = args._.map(String);
  return files.length > 0 ? files : [undefined];
};

/**
 * Detects explicit group lists whose cardinality differs from input count.
 *
 * @param {CsvstackArgs} args - Parsed grouping options.
 * @param {readonly unknown[]} paths - Resolved input collection.
 * @param {readonly string[]} groupValues - Explicit group labels.
 * @returns {boolean} Whether grouping cannot map one-to-one to inputs.
 */
export const groupsMismatch = (
  args: CsvstackArgs,
  paths: readonly unknown[],
  groupValues: readonly string[],
): boolean => {
  return args.groups !== undefined && !args.filenames && groupValues.length !== paths.length;
};

/**
 * Serializes stacked rows with optional line-number and BOM columns.
 *
 * @param {readonly string[]} headers - Unified output headers.
 * @param {readonly string[][]} rows - Rows aligned to the unified headers.
 * @param {CsvstackArgs} args - Output formatting options.
 * @returns {string} Complete CSV output.
 */
export const stackOutput = (
  headers: readonly string[],
  rows: readonly string[][],
  args: CsvstackArgs,
): string => {
  const numberedHeaders = args.linenumbers ? ['line_number', ...headers] : headers;
  const numberedRows = args.linenumbers
    ? rows.map((row, index) => [String(index + 1), ...row])
    : rows;

  return stringifyCsv([numberedHeaders, ...numberedRows], { addBom: args.addBom });
};

/**
 * Derives a stable grouping label from an input path.
 *
 * @param {string | undefined} path - Input filename or stdin sentinel.
 * @returns {string} Basename or the explicit stdin label.
 */
export const filenameGroup = (path: string | undefined): string => {
  return !path || path === '-' ? '<stdin>' : basename(path);
};

/**
 * Builds the argparse-compatible result for mismatched group cardinality.
 *
 * @returns {CliResult} Usage failure with exit code two.
 */
export const csvstackGroupMismatchResult = (): CliResult => {
  return { exitCode: 2, stdout: '', stderr: `${csvstackGroupMismatchError()}\n` };
};

/**
 * Formats the stable usage diagnostic for mismatched group cardinality.
 *
 * @returns {string} Multi-line argparse-compatible error text.
 */
export const csvstackGroupMismatchError = (): string => {
  return `usage: simple-csv-stack [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}]
                [-b] [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-S]
                [-H] [-K SKIP_LINES] [-v] [-l] [--add-bom] [--zero] [-V]
                [-g GROUPS] [-n GROUP_NAME] [--filenames]
                [FILE ...]
simple-csv-stack: error: The number of grouping values must be equal to the number of CSV files being stacked.`;
};
