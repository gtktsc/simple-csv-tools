import {
  normalizeTypedHeaders,
  parseCommandArgs,
  type PositionalArgs,
  validateTypedRows,
} from '@cli/commands/helpers';
import { asErrorMessage } from '@cli/errors';
import { usageTextForCommand } from '@cli/help';
import { readCommandInput } from '@cli/input';
import {
  addCommonOptions,
  commonDialect,
  commonInferenceOptions,
  type CommonOptions,
} from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { requireTextColumns, resolveTextColumns } from '@cli/text-columns';
import { splitColumnList } from '@services/columns';
import {
  formatTypedCsvRows,
  inferTypedColumnTypes,
  validateTypedLocale,
} from '@services/inference/typed';
import { csvSniffWarning, parseCsv, stringifyCsv } from '@services/parsing/csv';

import { joinPair, type JoinTable, resolveJoinColumnIds } from './execution.js';

type CsvjoinArgs = {
  columns?: string;
  outer?: boolean;
  left?: boolean;
  right?: boolean;
  sniffLimit?: number;
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

/**
 * Joins CSV tables sequentially or by inferred equality keys.
 *
 * @param {string[]} argv - Raw csvjoin arguments and input paths.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Joined CSV, compatibility warnings, and exit status.
 */
export const csvjoin = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseArgs(argv);
  const validation = validateArgs(args);
  if (validation) return validation;
  if (!args.noInference) validateTypedLocale(args.locale);

  const paths = args._.length > 0 ? args._.map(String) : [undefined];
  const loaded = await Promise.all(paths.map((path) => loadTable(path, args, context)));
  const tables = loaded.map(({ table }) => table);
  const stderr = [...new Set(loaded.flatMap(({ warnings }) => warnings))].join('');
  const columnValidation = validateColumnCount(args, tables.length);
  if (columnValidation) return columnValidation;
  requireTextColumns(
    args,
    tables.map(({ headers }) => headers),
  );
  const joinColumnIds = args.columns ? resolveJoinColumnIds(tables, args.columns, args.zero) : [];
  if (tables.length === 1) {
    return { exitCode: 0, stdout: stringifyJoined(tables[0], args), stderr };
  }

  let joined = tables[0];
  let joinStderr = '';
  // An outer join keeps every key column, so a row may carry its key in any of them.
  const joinedKeys = [joinColumnIds[0] ?? 0];
  for (const [index, next] of tables.slice(1).entries()) {
    const nextKey = joinColumnIds[index + 1] ?? 0;
    const width = joined.headers.length;
    const result = joinPair(joined, next, args, joinedKeys, nextKey);
    if (args.outer) joinedKeys.push(width + nextKey);
    joined = result.table;
    joinStderr += result.stderr;
  }
  return { exitCode: 0, stdout: stringifyJoined(joined, args), stderr: `${stderr}${joinStderr}` };
};

const parseArgs = (argv: string[]): Promise<CsvjoinArgs> =>
  parseCommandArgs<CsvjoinArgs>('simple-csv-join', argv, (parser) =>
    addCommonOptions(parser)
      .option('columns', { alias: 'c', type: 'string' })
      .option('outer', { type: 'boolean', default: false })
      .option('left', { type: 'boolean', default: false })
      .option('right', { type: 'boolean', default: false })
      .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
  );

const loadTable = async (
  path: string | undefined,
  args: CsvjoinArgs,
  context: CliContext,
): Promise<{ table: JoinTable; warnings: string[] }> => {
  const input = await readCommandInput(path, context, args.encoding);
  const inputOptions = {
    ...args,
    stdinTextMode: !path || path === '-',
  };
  const warning = csvSniffWarning(input, inputOptions);
  const table = parseCsv(input, commonDialect(inputOptions));
  try {
    validateTypedRows(table.headers, table.rows);
  } catch (error) {
    throw new Error(`${warning}${asErrorMessage(error)}`, { cause: error });
  }
  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const textColumns = resolveTextColumns(args, normalized.headers);
  const columnTypes = args.noInference
    ? normalized.headers.map(() => 'text' as const)
    : inferTypedColumnTypes(table.rows, normalized.headers.length, commonInferenceOptions(args));
  return {
    table: {
      ...table,
      headers: normalized.headers,
      columnTypes: columnTypes.map((type, index) => (textColumns.has(index) ? 'exact' : type)),
    },
    warnings: [warning, normalized.stderr].filter((value) => value !== ''),
  };
};

const validateArgs = (args: CsvjoinArgs): CliResult | undefined => {
  if ((args.left || args.right || args.outer) && !args.columns) {
    return commandError(args, 'You must provide join column names when performing an outer join.');
  }
  if (args.left && args.right) {
    return commandError(args, 'It is not valid to specify both a left and a right join.');
  }
  return undefined;
};

const validateColumnCount = (args: CsvjoinArgs, tableCount: number): CliResult | undefined => {
  if (!args.columns) return undefined;
  const count = splitColumnList(args.columns).length;
  return count === 1 || count === tableCount
    ? undefined
    : commandError(
        args,
        'The number of join column names must match the number of files, or be a single column name that exists in all files.',
      );
};

const stringifyJoined = (table: JoinTable, args: CsvjoinArgs): string => {
  const headers = args.linenumbers ? ['line_number', ...table.headers] : table.headers;
  const formattedRows = args.noInference
    ? table.rows
    : formatTypedCsvRows(
        table.rows,
        table.columnTypes.map((type) => (type === 'exact' ? 'text' : type)),
        {
          ...commonInferenceOptions(args),
          datetimeSeparator: 'T',
          textColumns: new Set(
            table.columnTypes.flatMap((type, index) => (type === 'exact' ? [index] : [])),
          ),
        },
      );
  const rows = args.linenumbers
    ? formattedRows.map((row, index) => [String(index + 1), ...row])
    : formattedRows;
  return stringifyCsv([headers, ...rows], { addBom: args.addBom });
};

const commandError = (args: CsvjoinArgs, message: string): CliResult => ({
  exitCode: 2,
  stdout: args.addBom ? '\uFEFF' : '',
  stderr: `${usage()}\nsimple-csv-join: error: ${message}\n`,
});

const usage = (): string => usageTextForCommand('simple-csv-join');
