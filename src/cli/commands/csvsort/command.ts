import {
  formatNames,
  normalizeTypedHeaders,
  positionalFile,
  validateTypedRows,
} from '@cli/commands/helpers';
import { CliError, formatCliError, RequiredHeaderError, withCliErrorStdout } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { resolveColumnIds } from '@services/columns';
import {
  formatTypedCsvRows,
  inferTypedColumnTypes,
  validateTypedLocale,
} from '@services/inference/typed';
import { csvSniffWarning, parseCsv, stringifyCsv } from '@services/parsing/csv';

import { parseCsvsortArgs } from './arguments.js';
import { compareRows, csvsortInferenceOptions, stableCsvsortResult } from './comparison.js';

type CsvsortArgs = Awaited<ReturnType<typeof parseCsvsortArgs>>;

/**
 * Sorts CSV rows stably using inferred value categories.
 *
 * @param {string[]} argv - Raw csvsort arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Sorted CSV, warnings, and exit status.
 */
export const csvsort = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvsortArgs(argv);
  validateCsvsortHeaders(args);
  if (!args.noInference && !args.names) validateTypedLocale(args.locale);

  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  const inputOptions = {
    ...args,
    sniffBeforeSkipLines: isStdin(inputFile) && Boolean(args.skipLines),
    stdinTextMode: isStdin(inputFile),
  };
  const table = parseCsv(input, commonDialect(inputOptions));
  const stderr = csvSniffWarning(input, inputOptions);
  if (args.names) {
    return { exitCode: 0, stdout: formatNames(table.headers, args.zero, args.addBom), stderr: '' };
  }

  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const headers = normalized.headers;
  try {
    validateTypedRows(headers, table.rows);
    const ids = resolveColumnIds(headers, args.columns, {
      zero: args.zero,
      defaultHeaders: table.defaultHeaders,
      tupleColumnNames: true,
    });
    const columnTypes = args.noInference
      ? headers.map(() => 'text' as const)
      : inferTypedColumnTypes(table.rows, headers.length, csvsortInferenceOptions(args));
    const sorted = table.rows
      .map((row, index) => ({ row, index }))
      .sort((left, right) =>
        stableCsvsortResult(
          compareRows(left.row, right.row, ids, args, columnTypes),
          left.index,
          right.index,
          args.reverse,
        ),
      )
      .map(({ row }) => row);
    const formattedRows = formatTypedCsvRows(sorted, columnTypes, csvsortInferenceOptions(args));
    const outputHeaders = args.linenumbers ? ['line_number', ...headers] : headers;
    const outputRows = args.linenumbers
      ? formattedRows.map((row, index) => [String(index + 1), ...row])
      : formattedRows;
    return {
      exitCode: 0,
      stdout: stringifyCsv([outputHeaders, ...outputRows], { addBom: args.addBom }),
      stderr: `${stderr}${normalized.stderr}`,
    };
  } catch (error) {
    return {
      exitCode: error instanceof CliError ? error.exitCode : 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: `${stderr}${normalized.stderr}${formatCliError(error, { argv, command: 'simple-csv-sort', cwd: context.cwd })}`,
    };
  }
};

const validateCsvsortHeaders = (args: CsvsortArgs): void => {
  if (args.names && args.noHeaderRow) {
    throw withCliErrorStdout(
      new RequiredHeaderError('You cannot use --no-header-row with the -n or --names options.'),
      args.addBom ? '\uFEFF' : '',
    );
  }
};

const isStdin = (inputFile: string | undefined): boolean =>
  inputFile === undefined || inputFile === '-';
