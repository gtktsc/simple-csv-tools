import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  explicitBooleanValueError,
  invalidValueError,
  missingValueError,
  shortClusterError,
  unknownArguments,
} from '@cli/commands/argparse-errors';
import { argvBeforeOptionBoundary } from '@cli/commands/argparse-values';
import { helpTextForCommand } from '@cli/help';
import type { ArgparseChoice, ArgparseOptionInfo, OptionArity } from '@csv-types/argparse';

import type { Argv } from 'yargs';

const moduleDirectory = dirname(fileURLToPath(import.meta.url));

const bundledRoot = resolve(moduleDirectory, '..');

/** Repository or bundled root containing the generated argparse manifest. */
export const repoRoot = existsSync(resolve(bundledRoot, 'schema/commands.json'))
  ? bundledRoot
  : resolve(moduleDirectory, '../../..');

type ArgparseManifestAction = {
  action: string;
  choices: ArgparseChoice[] | null;
  help: string | null;
  nargs: number | '?' | '+' | '*' | null;
  optionStrings: string[];
  type: string | null;
};

type ArgparseManifest = {
  commands: Record<string, { actions: ArgparseManifestAction[] }>;
};

const optionInfoCache = new Map<string, ArgparseOptionInfo | undefined>();

let argparseManifestCache: ArgparseManifest | undefined;

/**
 * Reproduces argparse validation precedence before yargs parses a command.
 *
 * @param {string} command - Canonical public command name.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string | undefined} Full usage-prefixed error, or undefined when valid.
 */
export const preflightArgparseError = (
  command: string,
  argv: readonly string[],
): string | undefined => {
  const info = argparseOptionInfo(command);
  if (!info) {
    return undefined;
  }

  const ambiguous = ambiguousLongOptionError(info, argv);
  if (ambiguous) {
    return `${info.usage}\n${command}: error: ${ambiguous}`;
  }

  const missing = missingValueError(info, argv);
  if (missing) {
    return `${info.usage}\n${command}: error: ${missing}`;
  }

  const invalidValue = invalidValueError(info, argv);
  if (invalidValue) {
    return `${info.usage}\n${command}: error: ${invalidValue}`;
  }

  const shortCluster = shortClusterError(info, argv);
  if (shortCluster) {
    return `${info.usage}\n${command}: error: ${shortCluster}`;
  }

  const explicitBooleanValue = explicitBooleanValueError(info, argv);
  if (explicitBooleanValue) {
    return `${info.usage}\n${command}: error: ${explicitBooleanValue}`;
  }

  const unknown = unknownArguments(info, argv);
  if (unknown.length > 0) {
    return `${info.usage}\n${command}: error: unrecognized arguments: ${unknown.join(' ')}`;
  }

  return undefined;
};

const ambiguousLongOptionError = (
  info: ArgparseOptionInfo,
  argv: readonly string[],
): string | undefined => {
  const longOptions = [...info.allowed].filter((option) => option.startsWith('--'));
  for (const argument of argvBeforeOptionBoundary(argv)) {
    if (!argument.startsWith('--') || argument === '--') continue;
    const option = argument.split('=', 1)[0];
    if (info.allowed.has(option)) continue;
    const candidates = longOptions.filter((candidate) => candidate.startsWith(option));
    if (candidates.length > 1) {
      return `ambiguous option: ${option} could match ${candidates.join(', ')}`;
    }
  }
  return undefined;
};

/**
 * Loads and caches the option contract for one command from the generated manifest.
 *
 * @param {string} command - Canonical public command name.
 * @returns {ArgparseOptionInfo | undefined} Resolved contract, or undefined when unavailable.
 */
export const argparseOptionInfo = (command: string): ArgparseOptionInfo | undefined => {
  if (optionInfoCache.has(command)) {
    return optionInfoCache.get(command);
  }

  const usage = helpTextForCommand(command)?.split('\n\n')[0];
  const actions = argparseManifest().commands[command]?.actions;
  if (!usage || !actions) {
    optionInfoCache.set(command, undefined);
    return undefined;
  }

  const allowed = new Set<string>();
  const displays = new Map<string, string>();
  const valueOptions = new Map<
    string,
    { display: string; arity: OptionArity; choices?: ArgparseChoice[]; valueKind?: 'int' }
  >();

  for (const action of actions) {
    if (action.optionStrings.length === 0) {
      continue;
    }
    const display = action.optionStrings.join('/');
    for (const flag of action.optionStrings) {
      allowed.add(flag);
      displays.set(flag, display);
      const arity = argparseActionArity(action);
      if (arity) {
        valueOptions.set(flag, {
          display,
          arity,
          choices: action.choices ?? undefined,
          valueKind: action.type === 'int' ? 'int' : undefined,
        });
      }
    }
  }

  const info = { usage, maxPositionals: maxPositionals(actions), allowed, displays, valueOptions };
  optionInfoCache.set(command, info);
  return info;
};

const argparseManifest = (): ArgparseManifest => {
  argparseManifestCache ??= JSON.parse(
    readFileSync(resolve(repoRoot, 'schema/commands.json'), 'utf8'),
  ) as ArgparseManifest;
  return argparseManifestCache;
};

/**
 * Applies manifest option types, aliases, arities, choices, and help to a yargs parser.
 *
 * @param {Argv} parser - Base yargs parser for the command.
 * @param {string} command - Canonical public command name.
 * @returns {Argv} Parser configured from the argparse manifest.
 */
export const applyArgparseSchema = (parser: Argv, command: string): Argv => {
  const actions = argparseManifest().commands[command]?.actions ?? [];
  let configured = parser;
  for (const action of actions) {
    if (
      action.optionStrings.length === 0 ||
      action.action === '_HelpAction' ||
      action.action === '_VersionAction'
    ) {
      continue;
    }
    configured = configureArgparseAction(configured, action);
  }
  return configured;
};

const configureArgparseAction = (parser: Argv, action: ArgparseManifestAction): Argv => {
  const primary = action.optionStrings.find((option) => option.startsWith('--')) as string;
  const aliases = action.optionStrings
    .filter((option) => option !== primary)
    .map((option) => option.replace(/^-+/, ''));
  return parser.option(primary.replace(/^-+/, ''), argparseActionOptions(action, aliases));
};

const argparseActionOptions = (action: ArgparseManifestAction, aliases: readonly string[]) => {
  const array = argparseActionIsArray(action);
  const type = argparseActionType(action);
  const nargs = argparseActionNargs(action);
  return {
    ...(aliases.length > 0 ? { alias: aliases } : {}),
    type,
    ...(array ? { array: true } : {}),
    ...(nargs === undefined ? {} : { nargs }),
    ...(action.choices ? { choices: action.choices } : {}),
    describe: action.help as string,
  } as const;
};

const argparseActionIsArray = (action: ArgparseManifestAction): boolean =>
  action.action === '_AppendAction' ||
  action.nargs === '+' ||
  action.nargs === '*' ||
  (typeof action.nargs === 'number' && action.nargs > 1);

const argparseActionType = (action: ArgparseManifestAction): 'boolean' | 'number' | 'string' => {
  if (action.nargs === 0) return 'boolean';
  return action.type === 'int' || action.type === 'float' ? 'number' : 'string';
};

const argparseActionNargs = (action: ArgparseManifestAction): number | undefined => {
  if (action.action === '_AppendAction' && (action.nargs === null || action.nargs === '?'))
    return 1;
  return typeof action.nargs === 'number' && action.nargs > 1 ? action.nargs : undefined;
};

/**
 * Computes the maximum positional arguments accepted by argparse actions.
 *
 * @param {readonly ArgparseManifestAction[]} actions - Manifest actions for one command.
 * @returns {number} Finite positional capacity or positive infinity for `*`/`+`.
 */
export const maxPositionals = (actions: readonly ArgparseManifestAction[]): number => {
  let count = 0;
  for (const action of actions.filter((candidate) => candidate.optionStrings.length === 0)) {
    if (action.nargs === '*' || action.nargs === '+') {
      return Number.POSITIVE_INFINITY;
    }
    count += typeof action.nargs === 'number' ? action.nargs : 1;
  }
  return count;
};

const argparseActionArity = (action: ArgparseManifestAction): OptionArity | undefined => {
  if (action.nargs === 0) {
    return undefined;
  }
  if (action.nargs === '+' || action.nargs === '*') {
    return { kind: 'plus' };
  }
  return { kind: 'fixed', count: typeof action.nargs === 'number' ? action.nargs : 1 };
};
