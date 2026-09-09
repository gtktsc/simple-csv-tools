import { CliError } from '@cli/errors';
import type { InvalidRecordMode, SchemaCommandOptions } from '@csv-types/cli';

export type { InvalidRecordMode, SchemaCommandOptions } from '@csv-types/cli';

type SchemaOptionState = {
  readonly remaining: string[];
  active: boolean;
  schema?: string;
  strictSchema: boolean;
  inferSchema: boolean;
  onInvalid: InvalidRecordMode;
  allowInvalid: boolean;
  rejects?: string;
  optionsEnabled: boolean;
};

/**
 * Extract exact schema pipeline flags before the command's compatibility parser runs.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {SchemaCommandOptions} Remaining tokens and validated schema pipeline policy.
 * @throws {CliError} When option combinations or values are invalid.
 */
export const parseSchemaCommandOptions = (argv: readonly string[]): SchemaCommandOptions => {
  const state: SchemaOptionState = {
    remaining: [],
    strictSchema: false,
    inferSchema: false,
    onInvalid: 'fail',
    allowInvalid: false,
    active: false,
    optionsEnabled: true,
  };

  for (let index = 0; index < argv.length; index += 1) {
    index += parseSchemaArgument(argv, index, state);
  }

  validateSchemaOptions(state);
  const { active, schema, strictSchema, inferSchema, onInvalid, allowInvalid, rejects } = state;
  return {
    argv: state.remaining,
    active,
    schema,
    strictSchema,
    inferSchema,
    onInvalid,
    allowInvalid,
    rejects,
  };
};

const parseSchemaArgument = (
  argv: readonly string[],
  index: number,
  state: SchemaOptionState,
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
  if (setSchemaFlag(argument, state)) return 0;
  const parsed = exactValueOption(argument, argv[index + 1], [
    '--schema',
    '--on-invalid',
    '--rejects',
  ]);
  if (!parsed) {
    state.remaining.push(argument);
    return 0;
  }
  state.active = true;
  assignSchemaValue(state, parsed.name, parsed.value);
  return parsed.inline ? 0 : 1;
};

const setSchemaFlag = (argument: string, state: SchemaOptionState): boolean => {
  const property = (
    {
      '--strict-schema': 'strictSchema',
      '--infer-schema': 'inferSchema',
      '--allow-invalid': 'allowInvalid',
    } as const
  )[argument as '--strict-schema'];
  if (!property) return false;
  state.active = true;
  state[property] = true;
  return true;
};

const assignSchemaValue = (state: SchemaOptionState, name: string, value: string): void => {
  if (name === '--schema') {
    if (state.schema !== undefined) throw new CliError('--schema may be specified once');
    state.schema = value;
    return;
  }
  if (name === '--rejects') {
    if (state.rejects !== undefined) throw new CliError('--rejects may be specified once');
    state.rejects = value;
    return;
  }
  if (!['fail', 'skip', 'collect'].includes(value))
    throw new CliError(
      `argument --on-invalid: invalid choice: '${value}' (choose from 'fail', 'skip', 'collect')`,
    );
  state.onInvalid = value as InvalidRecordMode;
};

const validateSchemaOptions = (state: SchemaOptionState): void => {
  const { strictSchema, inferSchema, schema, onInvalid, rejects } = state;
  if (strictSchema && inferSchema) {
    throw new CliError('--strict-schema and --infer-schema are mutually exclusive');
  }
  if (strictSchema && schema === undefined) {
    throw new CliError('--strict-schema requires --schema');
  }
  if (onInvalid === 'collect' && rejects === undefined) {
    throw new CliError('--on-invalid collect requires --rejects FILE.jsonl');
  }
  if (rejects !== undefined && onInvalid !== 'collect') {
    throw new CliError('--rejects is only valid with --on-invalid collect');
  }
  if (rejects === '-') throw new CliError('--rejects requires a file path, not -');
};

const exactValueOption = (
  argument: string,
  next: string | undefined,
  names: readonly string[],
): { readonly name: string; readonly value: string; readonly inline: boolean } | undefined => {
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
