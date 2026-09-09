import { lastOptionValue } from '@cli/options';
import type { CliResult } from '@cli/run';
import type { CsvjsonArgs } from '@csv-types/csvjson';

/**
 * Rejects incompatible GeoJSON and streaming option combinations before input is read.
 *
 * @param {CsvjsonArgs} args - Parsed csvjson options.
 * @returns {CliResult | undefined} Usage error result, or undefined when options are valid.
 */
export const validateCsvjsonArgs = (args: CsvjsonArgs): CliResult | undefined => {
  if (args.lat && !args.lon) {
    return csvjsonArgError('--lon is required whenever --lat is specified.');
  }
  if (args.lon && !args.lat) {
    return csvjsonArgError('--lat is required whenever --lon is specified.');
  }
  if (args.crs && !args.lat) {
    return csvjsonArgError('--crs is only allowed when --lat and --lon are also specified.');
  }
  if (args.type && !args.lat) {
    return csvjsonArgError('--type is only allowed when --lat and --lon are also specified.');
  }
  if (args.geometry && !args.lat) {
    return csvjsonArgError('--geometry is only allowed when --lat and --lon are also specified.');
  }
  if (args.key && args.stream && !(args.lat && args.lon)) {
    return csvjsonArgError(
      '--key is only allowed with --stream when --lat and --lon are also specified.',
    );
  }

  return undefined;
};

const csvjsonArgError = (message: string): CliResult => {
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${csvjsonUsage()}\ncsvjson: error: ${message}\n`,
  };
};

const csvjsonUsage = (): string => {
  return `usage: csvjson [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
               [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-L LOCALE]
               [-S] [--blanks] [--null-value NULL_VALUES [NULL_VALUES ...]]
               [--date-format DATE_FORMAT] [--datetime-format DATETIME_FORMAT]
               [--no-leading-zeroes] [-H] [-K SKIP_LINES] [-v] [-l]
               [--add-bom] [--zero] [-V] [-i INDENT] [-k KEY] [--lat LAT]
               [--lon LON] [--type TYPE] [--geometry GEOMETRY] [--crs CRS]
               [--no-bbox] [--stream] [-y SNIFF_LIMIT] [-I]
               [FILE]`;
};

/**
 * Determines whether csvjson can preserve its contract without table-wide inference.
 *
 * @param {CsvjsonArgs} args - Parsed command options.
 * @returns {boolean} Whether raw row-by-row conversion is semantically safe.
 */
export const canStreamCsvjson = (args: CsvjsonArgs): boolean => {
  return Boolean(
    args.stream &&
      args.noInference &&
      lastOptionValue(args.snifflimit) === 0 &&
      !(lastOptionValue(args.skipLines) ?? 0),
  );
};
