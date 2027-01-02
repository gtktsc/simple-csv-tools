import { columnStats, scalarStat } from '@cli/commands/csvstat/metrics';
import { formatTextStat, statCsv, statJson } from '@cli/commands/csvstat/output';
import { validateCsvstatArgs } from '@cli/commands/csvstat/validation';
import {
  formatNames,
  normalizeTypedHeaders,
  parseCommandArgs,
  positionalFile,
  validateTypedRows,
} from '@cli/commands/helpers';
import { CliError, formatCliError, RequiredHeaderError, withCliErrorStdout } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import { addCommonOptions, commonDialect, commonInferenceOptions } from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { columnOptions, requireTextColumns, resolveTextColumns } from '@cli/text-columns';
import type { CsvstatArgs } from '@csv-types/csvstat';
import { resolveColumnIds } from '@services/columns';
import { inferTypedColumnTypes, validateTypedLocale } from '@services/inference/typed';
import { csvSniffWarning, parseCsv } from '@services/parsing/csv';

/**
 * Computes descriptive statistics for selected CSV columns.
 *
 * @param {string[]} argv - Raw csvstat arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Requested statistics, warnings, and exit status.
 */
export const csvstat = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCommandArgs<CsvstatArgs>('simple-csv-stat', argv, (parser) =>
    addCommonOptions(parser)
      .option('names', { alias: 'n', type: 'boolean', default: false })
      .option('columns', { alias: 'c', type: 'string' })
      .option('count', { type: 'boolean', default: false })
      .option('json', { type: 'boolean', default: false })
      .option('indent', { alias: 'i', type: 'number' })
      .option('csv', { type: 'boolean', default: false })
      .option('type', { type: 'boolean', default: false })
      .option('mean', { type: 'boolean', default: false })
      .option('sum', { type: 'boolean', default: false })
      .option('median', { type: 'boolean', default: false })
      .option('min', { type: 'boolean', default: false })
      .option('max', { type: 'boolean', default: false })
      .option('unique', { type: 'boolean', default: false })
      .option('nulls', { type: 'boolean', default: false })
      .option('non-nulls', { type: 'boolean', default: false })
      .option('stdev', { type: 'boolean', default: false })
      .option('len', { type: 'boolean', default: false })
      .option('max-precision', { type: 'boolean', default: false })
      .option('freq', { type: 'boolean', default: false })
      .option('freq-count', { type: 'number' })
      .option('decimal-format', { type: 'string', default: '%.3f' })
      .option('no-grouping-separator', { alias: 'G', type: 'boolean', default: false })
      .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
  );
  const validation = validateCsvstatInvocation(args);
  if (validation) return validation;
  if (!args.noInference && !args.names && !args.count) {
    validateTypedLocale(args.locale);
  }
  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  const inputOptions = {
    ...args,
    stdinTextMode: !inputFile || inputFile === '-',
  };
  const table = parseCsv(input, commonDialect(inputOptions));

  if (args.names) {
    return csvstatResult(args, formatNames(table.headers, args.zero));
  }
  if (args.count) {
    return csvstatResult(args, `${table.rows.length}\n`);
  }

  const stderr = csvSniffWarning(input, inputOptions);
  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const headers = normalized.headers;
  const tableStderr = `${stderr}${normalized.stderr}`;

  try {
    return csvstatTableResult(
      args,
      headers,
      table.rows,
      table.defaultHeaders ?? false,
      tableStderr,
    );
  } catch (error) {
    return {
      exitCode: error instanceof CliError ? error.exitCode : 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: `${tableStderr}${formatCliError(error, { argv, command: 'simple-csv-stat', cwd: context.cwd })}`,
    };
  }
};

const validateCsvstatInvocation = (args: CsvstatArgs): CliResult | undefined => {
  const validation = validateCsvstatArgs(args);
  if (validation) return validation;
  if (args.names && args.noHeaderRow)
    throw withCliErrorStdout(
      new RequiredHeaderError('You cannot use --no-header-row with the -n or --names options.'),
      args.addBom ? '\uFEFF' : '',
    );
  return undefined;
};

const csvstatTableResult = (
  args: CsvstatArgs,
  headers: string[],
  rows: string[][],
  defaultHeaders: boolean,
  stderr: string,
): CliResult => {
  validateTypedRows(headers, rows);
  const ids = resolveColumnIds(headers, args.columns, {
    zero: args.zero,
    defaultHeaders,
    tupleColumnNames: true,
  });
  requireTextColumns(args, [headers]);
  const textColumns = resolveTextColumns(args, headers);
  const allTypes = args.noInference
    ? headers.map(() => 'text' as const)
    : inferTypedColumnTypes(rows, headers.length, {
        ...commonInferenceOptions(args),
        textColumns,
      });
  const stats = ids.map((index) =>
    columnStats({
      columnId: index + 1,
      columnName: headers[index],
      columnType: allTypes[index],
      values: rows.map((row) => (index in row ? row[index] : undefined)),
      options: commonInferenceOptions(columnOptions(args, textColumns, index)),
    }),
  );
  const scalar = scalarStat(args, stats);
  if (scalar) return csvstatResult(args, scalar, stderr);
  if (args.json) return csvstatResult(args, statJson(stats, args), stderr);
  if (args.csv) return csvstatResult(args, statCsv(stats, args), stderr);
  return csvstatResult(
    args,
    `${stats.map((stat) => formatTextStat(stat, args)).join('')}Row count: ${rows.length}\n`,
    stderr,
  );
};

const csvstatResult = (args: CsvstatArgs, stdout: string, stderr = ''): CliResult => {
  return {
    exitCode: 0,
    stdout: `${args.addBom ? '\uFEFF' : ''}${stdout}`,
    stderr,
  };
};
