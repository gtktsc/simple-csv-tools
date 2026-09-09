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
    stderr: `${in2csvUsage()}\nin2csv: error: ${message}\n`,
  };
};

const in2csvUsage = (): string => {
  return `usage: in2csv [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
              [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-L LOCALE]
              [-S] [--blanks] [--null-value NULL_VALUES [NULL_VALUES ...]]
              [--date-format DATE_FORMAT] [--datetime-format DATETIME_FORMAT]
              [--no-leading-zeroes] [-H] [-K SKIP_LINES] [-v] [-l] [--add-bom]
              [--zero] [-V] [-f {csv,dbf,fixed,geojson,json,ndjson,xls,xlsx}]
              [-s SCHEMA] [-k KEY] [-n] [--sheet SHEET]
              [--write-sheets WRITE_SHEETS] [--use-sheet-names]
              [--reset-dimensions] [--encoding-xls ENCODING_XLS]
              [-y SNIFF_LIMIT] [-I]
              [FILE]`;
};
