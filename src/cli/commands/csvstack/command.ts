import { parseCsvstackArgs } from '@cli/commands/csvstack/arguments';
import {
  csvstackGroupMismatchResult,
  filenameGroup,
  groupsMismatch,
  inputPaths,
  stackOutput,
} from '@cli/commands/csvstack/output';
import { csvstackSchemaStream } from '@cli/commands/csvstack/schema';
import { CliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import { parseInputManifestCommandOptions } from '@cli/input-manifest-options';
import { commonDialect } from '@cli/options';
import { type CliContext, type CliResult, collectCliStreamResult } from '@cli/run';
import { parseSchemaCommandOptions } from '@cli/schema-options';
import type { StackSchemaCommonOptions } from '@csv-types/csvstack';
import { parseCsv, valueAt } from '@services/parsing/csv';

/**
 * Removes schema-common options before csvstack's legacy parser sees remaining arguments.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {StackSchemaCommonOptions} Parsed inference values and remaining arguments.
 */
export const parseStackSchemaCommonOptions = (
  argv: readonly string[],
): StackSchemaCommonOptions => {
  const state: StackCommonState = {
    remaining: [],
    blanks: false,
    nullValue: [],
    optionsEnabled: true,
  };
  for (let index = 0; index < argv.length; index += 1) {
    index += parseStackCommonArgument(argv, index, state);
  }
  return {
    argv: state.remaining,
    locale: state.locale,
    blanks: state.blanks,
    nullValue: state.nullValue.length > 0 ? state.nullValue : undefined,
  };
};

type StackCommonState = {
  readonly remaining: string[];
  locale?: string;
  blanks: boolean;
  readonly nullValue: string[];
  optionsEnabled: boolean;
};

const parseStackCommonArgument = (
  argv: readonly string[],
  index: number,
  state: StackCommonState,
): number => {
  const argument = argv[index];
  if (!state.optionsEnabled) {
    state.remaining.push(argument);
    return 0;
  }
  if (argument === '--') {
    state.optionsEnabled = false;
    state.remaining.push(argument);
    return 0;
  }
  if (argument === '--blanks') {
    state.blanks = true;
    return 0;
  }
  const option = stackCommonValueOption(argument, argv[index + 1]);
  if (!option) {
    state.remaining.push(argument);
    return 0;
  }
  if (option.name === '--locale') {
    if (state.locale !== undefined) throw new CliError('--locale may be specified once');
    state.locale = option.value;
  } else {
    state.nullValue.push(option.value);
  }
  return option.inline ? 0 : 1;
};

const stackCommonValueOption = (
  argument: string,
  next: string | undefined,
): { name: '--locale' | '--null-value'; value: string; inline: boolean } | undefined => {
  const name =
    argument === '-L' || argument === '--locale' || argument.startsWith('--locale=')
      ? '--locale'
      : argument === '--null-value' || argument.startsWith('--null-value=')
        ? '--null-value'
        : undefined;
  if (!name) return undefined;
  const inline = argument !== name && argument !== '-L';
  const value = inline ? argument.slice(name.length + 1) : next;
  if (!value || (!inline && value === '--'))
    throw new CliError(`argument ${name}: expected one argument`);
  return { name, value, inline };
};

/**
 * Stacks CSV inputs through the schema-aware or compatibility execution path.
 *
 * @param {string[]} argv - Raw csvstack arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Stacked CSV, diagnostics, and exit status.
 */
export const csvstack = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const schemaOptions = parseSchemaCommandOptions(argv);
  let manifestOptions = parseInputManifestCommandOptions(schemaOptions.argv);
  if (schemaOptions.active || manifestOptions.active) {
    const common = parseStackSchemaCommonOptions(manifestOptions.argv);
    manifestOptions = { ...manifestOptions, argv: common.argv };
    return collectCliStreamResult(
      csvstackSchemaStream(schemaOptions, manifestOptions, common, context),
    );
  }
  return csvstackLegacy(argv, context);
};

/**
 * Runs the original in-memory stacking behavior when schema workflows are inactive.
 *
 * @param {string[]} argv - Raw csvstack arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Unioned CSV rows or the first compatibility error.
 */
export const csvstackLegacy = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvstackArgs(argv);
  const paths = inputPaths(args);
  const groupValues = args.groups?.split(',') ?? [];
  if (groupsMismatch(args, paths, groupValues)) {
    return csvstackGroupMismatchResult();
  }
  const tables = await Promise.all(
    paths.map(async (path) => {
      const input = await readCommandInput(path, context, args.encoding);
      return {
        path,
        table: parseCsv(input, commonDialect({ ...args, stdinTextMode: !path || path === '-' })),
      };
    }),
  );
  const headers = args.noHeaderRow
    ? tables[0].table.headers
    : [...new Set(tables.flatMap(({ table }) => table.headers))];
  const withGroup = args.filenames || args.groups !== undefined;
  const outputHeaders = withGroup ? [args.groupName ?? 'group', ...headers] : headers;
  const rows: string[][] = [];
  for (const [tableIndex, { path, table }] of tables.entries()) {
    for (const row of table.rows) {
      if (!args.noHeaderRow && row.length > table.headers.length) {
        return {
          exitCode: 1,
          stdout: stackOutput(outputHeaders, rows, args),
          stderr: 'ValueError: dict contains fields not in fieldnames: None\n',
        };
      }
      const cells = args.noHeaderRow
        ? row
        : headers.map((header) => valueAt(row, table.headers.lastIndexOf(header)));
      rows.push(
        withGroup
          ? [args.filenames ? filenameGroup(path) : groupValues[tableIndex], ...cells]
          : cells,
      );
    }
  }

  return { exitCode: 0, stdout: stackOutput(outputHeaders, rows, args), stderr: '' };
};

export { parseCsvstackArgs } from './arguments.js';
