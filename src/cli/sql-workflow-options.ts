import { CliError } from '@cli/errors';
import type { NamedSqlResult, SqlWorkflowOptions } from '@csv-types/cli';

export type { NamedSqlResult, SqlWorkflowOptions } from '@csv-types/cli';

type SqlWorkflowState = {
  readonly remaining: string[];
  queryFile?: string;
  script?: string;
  executionManifest?: string;
  readonly results: NamedSqlResult[];
  optionsEnabled: boolean;
};

/**
 * Extracts exact query-file, script, result, and execution-manifest workflow options.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {SqlWorkflowOptions} Remaining tokens and validated workflow configuration.
 * @throws {CliError} When exclusivity, uniqueness, or required companion rules fail.
 */
export const parseSqlWorkflowOptions = (argv: readonly string[]): SqlWorkflowOptions => {
  const state: SqlWorkflowState = { remaining: [], results: [], optionsEnabled: true };

  for (let index = 0; index < argv.length; index += 1) {
    index += parseWorkflowArgument(argv, index, state);
  }

  validateWorkflowOptions(state);
  const { queryFile, script, executionManifest, results } = state;
  return {
    argv: state.remaining,
    active:
      queryFile !== undefined ||
      script !== undefined ||
      results.length > 0 ||
      executionManifest !== undefined,
    queryFile,
    script,
    results,
    executionManifest,
  };
};

const parseWorkflowArgument = (
  argv: readonly string[],
  index: number,
  state: SqlWorkflowState,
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
  const parsed = exactWorkflowOption(argument, argv[index + 1]);
  if (!parsed) {
    state.remaining.push(argument);
    return 0;
  }
  assignWorkflowOption(state, parsed.name, parsed.value);
  return parsed.inline ? 0 : 1;
};

const assignWorkflowOption = (state: SqlWorkflowState, name: string, value: string): void => {
  if (name === '--query-file') {
    if (state.queryFile !== undefined) throw new CliError('--query-file may be specified once');
    state.queryFile = value;
    return;
  }
  if (name === '--script') {
    if (state.script !== undefined) throw new CliError('--script may be specified once');
    state.script = value;
    return;
  }
  if (name === '--execution-manifest') {
    if (state.executionManifest !== undefined)
      throw new CliError('--execution-manifest may be specified once');
    state.executionManifest = value;
    return;
  }
  const equals = value.indexOf('=');
  if (equals < 1 || equals === value.length - 1) throw new CliError('--result requires NAME=PATH');
  state.results.push({ name: value.slice(0, equals), path: value.slice(equals + 1) });
};

const validateWorkflowOptions = (state: SqlWorkflowState): void => {
  const { queryFile, script, executionManifest, results } = state;
  if (new Set(results.map(({ name }) => name)).size !== results.length) {
    throw new CliError('--result names must be unique');
  }
  if (results.filter(({ path }) => path === '-').length > 1) {
    throw new CliError('at most one --result may use PATH=-');
  }
  if (script !== undefined) {
    if (queryFile !== undefined)
      throw new CliError('--script and --query-file are mutually exclusive');
    if (results.length === 0)
      throw new CliError('--script requires at least one --result NAME=PATH');
    if (executionManifest === undefined) {
      throw new CliError('--script requires --execution-manifest FILE.json');
    }
  } else if (results.length > 0 || executionManifest !== undefined) {
    throw new CliError('--result and --execution-manifest require --script');
  }
};

const exactWorkflowOption = (
  argument: string,
  next: string | undefined,
): { readonly name: string; readonly value: string; readonly inline: boolean } | undefined => {
  const names = ['--query-file', '--script', '--result', '--execution-manifest'];
  const name = names.find(
    (candidate) => argument === candidate || argument.startsWith(`${candidate}=`),
  );
  if (!name) return undefined;
  const inline = argument !== name;
  const value = inline ? argument.slice(name.length + 1) : next;
  if (value === undefined || value === '' || (!inline && value === '--')) {
    throw new CliError(`argument ${name}: expected one argument`);
  }
  return { name, value, inline };
};
