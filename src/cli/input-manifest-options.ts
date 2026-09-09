import { CliError } from '@cli/errors';
import type { InputManifestCommandOptions } from '@csv-types/cli';

export type { InputManifestCommandOptions } from '@csv-types/cli';

type ManifestOptionState = {
  readonly remaining: string[];
  inputs?: string;
  pathColumn?: string;
  metadata: string[];
  optionsEnabled: boolean;
};

/**
 * Extract exact manifest options without involving legacy long-option abbreviation.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {InputManifestCommandOptions} Remaining tokens and validated manifest configuration.
 * @throws {CliError} When dependencies, paths, or metadata names are invalid.
 */
export const parseInputManifestCommandOptions = (
  argv: readonly string[],
): InputManifestCommandOptions => {
  const state: ManifestOptionState = { remaining: [], metadata: [], optionsEnabled: true };

  for (let index = 0; index < argv.length; index += 1) {
    index += parseManifestArgument(argv, index, state);
  }

  const { inputs, pathColumn, metadata } = state;
  const active = inputs !== undefined || pathColumn !== undefined || metadata.length > 0;
  if (active && inputs === undefined)
    throw new CliError('--path-column and --metadata require --inputs');
  if (inputs === '-') throw new CliError('--inputs requires a manifest file path, not -');
  if (inputs !== undefined && pathColumn === undefined)
    throw new CliError('--inputs requires --path-column');
  if (pathColumn && metadata.includes(pathColumn)) {
    throw new CliError('--path-column must not also be listed in --metadata');
  }

  return { argv: state.remaining, active, inputs, pathColumn, metadata };
};

const parseManifestArgument = (
  argv: readonly string[],
  index: number,
  state: ManifestOptionState,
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
  const parsed = exactManifestOption(argument, argv[index + 1]);
  if (!parsed) {
    state.remaining.push(argument);
    return 0;
  }
  assignManifestOption(state, parsed.name, parsed.value);
  return parsed.inline ? 0 : 1;
};

const assignManifestOption = (state: ManifestOptionState, name: string, value: string): void => {
  if (name === '--inputs') {
    if (state.inputs !== undefined) throw new CliError('--inputs may be specified once');
    state.inputs = value;
    return;
  }
  if (name === '--path-column') {
    if (state.pathColumn !== undefined) throw new CliError('--path-column may be specified once');
    state.pathColumn = value;
    return;
  }
  if (state.metadata.length > 0) throw new CliError('--metadata may be specified once');
  state.metadata = value.split(',');
  if (state.metadata.some((column) => column === ''))
    throw new CliError('--metadata contains an empty column name');
  if (new Set(state.metadata).size !== state.metadata.length)
    throw new CliError('--metadata contains duplicate columns');
};

const exactManifestOption = (
  argument: string,
  next: string | undefined,
): { readonly name: string; readonly value: string; readonly inline: boolean } | undefined => {
  const names = ['--inputs', '--path-column', '--metadata'];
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
