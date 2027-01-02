import yargs from 'yargs/yargs';

import {
  abbreviatedOptions,
  applyArgparseSchema,
  argparseOptionInfo,
  preflightArgparseError,
  singleValueOptionKeys,
} from '@cli/commands/argparse-manifest';
import {
  argparseMessage,
  argvBeforeOptionBoundary,
  isMissingArgparseValue,
  negativeNumberLike,
  parseOptionToken,
} from '@cli/commands/argparse-values';
import { CliError, recordCliVerbose } from '@cli/errors';
import { cliCommandName } from '@constants/commands';
import type { ArgparseOptionInfo } from '@csv-types/argparse';
import type { ArgparseSpecialAction, PositionalArgs } from '@csv-types/cli';
import { normalizeIntegerText as normalizeIntText } from '@services/inference/number-format';

import type { Argv } from 'yargs';

export { repoRoot } from './argparse-manifest.js';
export { argvBeforeOptionBoundary } from './argparse-values.js';

// Protect argparse values that yargs would reinterpret as stdin, options, or numbers.
const argparseDashValue = '\0simple-csv-tools-argparse-dash-value\0';

const argparseNegativeValuePrefix = '\0simple-csv-tools-argparse-negative-value:';

/**
 * Parses command arguments through manifest-backed argparse compatibility.
 *
 * Values that yargs would reinterpret are protected before parsing and restored
 * afterward; preflight errors retain Python argparse wording and exit code 2.
 *
 * @template T
 * @param {string} command - Public command name or executable alias.
 * @param {string[]} argv - Mutable-shape argument tokens supplied to yargs.
 * @param {(parser: Argv) => Argv} build - Command-specific parser customization.
 * @param {readonly string[]} sourceArgv - Original tokens used for verbose-state tracking.
 * @returns {Promise<T>} Parsed positional and named arguments.
 * @throws {CliError} When compatibility preflight or yargs parsing fails.
 */
export const parseCommandArgs = async <T extends PositionalArgs>(
  command: string,
  argv: string[],
  build: (parser: Argv) => Argv,
  sourceArgv: readonly string[] = argv,
): Promise<T> => {
  command = cliCommandName(command);
  const normalizedArgv = normalizeShortOptionClusters(
    command,
    normalizeLongOptionAbbreviations(command, argv),
  );
  const argparseError = preflightArgparseError(command, normalizedArgv);
  if (argparseError) {
    throw new CliError(argparseError, 2);
  }
  const parserArgv = normalizeArgparseIntValues(command, normalizedArgv);

  const parser = build(
    applyArgparseSchema(yargs(protectArgparseValues(command, parserArgv)), command)
      .scriptName(command)
      .exitProcess(false)
      .parserConfiguration({
        'boolean-negation': false,
        'parse-positional-numbers': false,
      })
      .showHelpOnFail(false)
      .help('help')
      .version(false)
      .strictOptions()
      .fail((message, error) => {
        throw new CliError(
          argparseMessage(command, message ?? error?.message ?? 'Invalid arguments', argv),
          2,
        );
      }),
  );

  const parsed = keepLastOptionValues(
    command,
    restoreProtectedArgparseValues((await parser.parseAsync()) as unknown as T),
  );
  recordCliVerbose(sourceArgv, Boolean((parsed as T & { verbose?: unknown }).verbose));
  return parsed;
};

const protectArgparseValues = (command: string, argv: readonly string[]): string[] => {
  const info = argparseOptionInfo(command);
  if (!info) return [...argv];

  const protectedArgv: string[] = [];
  // yargs reads a file after `--null-value=NA` as a second value, so these tokens go last.
  const inlineLists: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const parsed = parseOptionToken(token, info);
    if (parsed.stopOptions) return [...protectedArgv, ...inlineLists, ...argv.slice(index)];

    const valueInfo =
      parsed.option === undefined ? undefined : info.valueOptions.get(parsed.option);
    if (parsed.hasInlineValue && valueInfo?.arity.kind === 'plus') {
      inlineLists.push(token);
      continue;
    }
    protectedArgv.push(protectPositionalArgparseValue(token, parsed));
    if (!valueInfo || parsed.hasInlineValue) continue;

    const valueCount =
      valueInfo.arity.kind === 'fixed'
        ? valueInfo.arity.count
        : argparsePlusValueCount(argv, index + 1);
    for (let offset = 1; offset <= valueCount && index + offset < argv.length; offset += 1) {
      const value = argv[index + offset];
      protectedArgv.push(protectOptionArgparseValue(value, valueInfo.valueKind));
    }
    index += valueCount;
  }
  return [...protectedArgv, ...inlineLists];
};

const protectPositionalArgparseValue = (
  token: string,
  parsed: ReturnType<typeof parseOptionToken>,
): string =>
  parsed.option === undefined && !parsed.stopOptions && negativeNumberLike(token)
    ? `${argparseNegativeValuePrefix}${encodeURIComponent(token)}`
    : token;

const protectOptionArgparseValue = (value: string, kind: string | undefined): string => {
  if (value === '-') return argparseDashValue;
  return kind !== 'int' && negativeNumberLike(value)
    ? `${argparseNegativeValuePrefix}${encodeURIComponent(value)}`
    : value;
};

const argparsePlusValueCount = (argv: readonly string[], startIndex: number): number => {
  let count = 0;
  while (startIndex + count < argv.length && !isMissingArgparseValue(argv[startIndex + count])) {
    count += 1;
  }
  return count;
};

/**
 * Counts following option values without changing the original token spelling.
 *
 * @param {string} command - Public command name or executable alias.
 * @param {readonly string[]} argv - Raw argument tokens.
 * @param {number} index - Position of the option token.
 * @returns {number} Following values consumed by the manifest-backed option.
 */
export const argparseOptionValueCount = (
  command: string,
  argv: readonly string[],
  index: number,
): number => {
  command = cliCommandName(command);
  const info = argparseOptionInfo(command);
  if (!info) return 0;
  const normalized = normalizeShortOptionClusters(
    command,
    normalizeLongOptionAbbreviations(command, [argv[index]]),
  );
  for (let offset = 0; offset < normalized.length; offset += 1) {
    const parsed = parseOptionToken(normalized[offset], info);
    const value = parsed.option === undefined ? undefined : info.valueOptions.get(parsed.option);
    if (!value) continue;
    if (value.arity.kind === 'plus') return argparsePlusValueCount(argv, index + 1);
    const inlineValues = parsed.hasInlineValue ? 1 : normalized.length - offset - 1;
    return Math.max(0, value.arity.count - inlineValues);
  }
  return 0;
};

const restoreProtectedArgparseValues = <T extends PositionalArgs>(parsed: T): T => {
  const values = parsed as unknown as Record<string, unknown>;
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (typeof value === 'string') {
      values[key] = restoreArgparseValue(value);
    } else if (Array.isArray(value)) {
      values[key] = value.map((item: unknown) =>
        typeof item === 'string' ? restoreArgparseValue(item) : item,
      );
    }
  }
  return parsed;
};

/** yargs collects a repeated option in an array; only options that hold a list may keep it. */
const keepLastOptionValues = <T extends PositionalArgs>(command: string, parsed: T): T => {
  const values = parsed as unknown as Record<string, unknown>;
  for (const key of singleValueOptionKeys(command)) {
    const value = values[key];
    if (Array.isArray(value)) values[key] = value.at(-1);
  }
  return parsed;
};

const restoreArgparseValue = (value: string): string => {
  if (value === argparseDashValue) return '-';
  if (value.startsWith(argparseNegativeValuePrefix)) {
    return decodeURIComponent(value.slice(argparseNegativeValuePrefix.length));
  }
  return value;
};

/**
 * Detects help or version actions without consuming invalid command arguments.
 *
 * Option values and the `--` boundary are respected so literal help/version
 * tokens cannot trigger an action accidentally.
 *
 * @param {string} command - Public command name or executable alias.
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {ArgparseSpecialAction | undefined} Requested action, or undefined.
 */
export const detectArgparseSpecialAction = (
  command: string,
  argv: readonly string[],
): ArgparseSpecialAction | undefined => {
  command = cliCommandName(command);
  const info = argparseOptionInfo(command);
  if (!info) {
    const optionArgv = argvBeforeOptionBoundary(argv);
    if (optionArgv.includes('--help') || optionArgv.includes('-h')) return 'help';
    if (optionArgv.includes('--version') || optionArgv.includes('-V')) return 'version';
    return undefined;
  }

  const normalized = normalizeShortOptionClusters(
    command,
    normalizeLongOptionAbbreviations(command, argv),
  );
  for (let index = 0; index < normalized.length; index += 1) {
    const parsed = parseOptionToken(normalized[index], info);
    if (parsed.stopOptions) {
      break;
    }
    if (!parsed.option) {
      continue;
    }

    const valueInfo = info.valueOptions.get(parsed.option);
    if (valueInfo) {
      const consumed = consumeSpecialActionValues(
        normalized,
        index,
        parsed.hasInlineValue,
        valueInfo.arity,
      );
      if (consumed === undefined) return undefined;
      index += consumed;
      continue;
    }

    if (parsed.option === '--help' || parsed.option === '-h') return 'help';
    if (parsed.option === '--version' || parsed.option === '-V') return 'version';
  }
  return undefined;
};

const consumeSpecialActionValues = (
  argv: readonly string[],
  index: number,
  inline: boolean,
  arity: { readonly kind: 'fixed'; readonly count: number } | { readonly kind: 'plus' },
): number | undefined => {
  if (inline) return 0;
  if (arity.kind === 'fixed') {
    for (let offset = 1; offset <= arity.count; offset += 1) {
      if (isMissingArgparseValue(argv[index + offset])) return undefined;
    }
    return arity.count;
  }
  if (isMissingArgparseValue(argv[index + 1])) return undefined;
  let consumed = 0;
  while (
    index + consumed + 1 < argv.length &&
    !isMissingArgparseValue(argv[index + consumed + 1])
  ) {
    consumed += 1;
  }
  return consumed;
};

const normalizeLongOptionAbbreviations = (command: string, argv: readonly string[]): string[] => {
  const info = argparseOptionInfo(command);
  if (!info) return [...argv];
  const normalized: string[] = [];
  let optionsEnabled = true;
  for (const argument of argv) {
    if (!optionsEnabled) {
      normalized.push(argument);
      continue;
    }
    if (argument === '--') {
      optionsEnabled = false;
      normalized.push(argument);
      continue;
    }
    const match = /^(--[^=]+)(=.*)?$/.exec(argument);
    const option = match?.[1];
    if (!option || info.allowed.has(option)) {
      normalized.push(argument);
      continue;
    }
    const candidates = abbreviatedOptions(info, option);
    normalized.push(candidates.length === 1 ? `${candidates[0]}${match?.[2] ?? ''}` : argument);
  }
  return normalized;
};

const normalizeShortOptionClusters = (command: string, argv: readonly string[]): string[] => {
  const info = argparseOptionInfo(command);
  if (!info) return [...argv];
  const normalized: string[] = [];
  let optionsEnabled = true;
  for (const argument of argv) {
    if (!optionsEnabled) {
      normalized.push(argument);
      continue;
    }
    if (argument === '--') {
      optionsEnabled = false;
      normalized.push(argument);
      continue;
    }
    if (!/^-[^-].+/.test(argument) || argument.length === 2) {
      normalized.push(argument);
      continue;
    }
    const expanded = expandShortOptionCluster(argument, info);
    normalized.push(...expanded);
  }
  return normalized;
};

const normalizeArgparseIntValues = (command: string, argv: readonly string[]): string[] => {
  const info = argparseOptionInfo(command);
  if (!info) return [...argv];
  const normalized = [...argv];

  for (let index = 0; index < normalized.length; index += 1) {
    const token = normalized[index];
    const parsed = parseOptionToken(token, info);
    if (parsed.stopOptions) break;
    if (!parsed.option) continue;
    const valueInfo = info.valueOptions.get(parsed.option);
    if (valueInfo?.valueKind !== 'int') continue;

    if (parsed.hasInlineValue) {
      const valueStart = token.indexOf('=') + 1;
      const value = normalizeIntText(token.slice(valueStart)) as string;
      normalized[index] = `${token.slice(0, valueStart)}${value}`;
      continue;
    }

    const count = valueInfo.arity.kind === 'fixed' ? valueInfo.arity.count : 1;
    for (let offset = 1; offset <= count && index + offset < normalized.length; offset += 1) {
      normalized[index + offset] = normalizeIntText(normalized[index + offset]) as string;
    }
    index += count;
  }

  return normalized;
};

const expandShortOptionCluster = (argument: string, info: ArgparseOptionInfo): string[] => {
  const expanded: string[] = [];
  for (let index = 1; index < argument.length; index += 1) {
    const option = `-${argument.charAt(index)}`;
    if (!info.allowed.has(option)) {
      return [argument];
    }
    expanded.push(option);
    if (info.valueOptions.has(option)) {
      const attachedValue = argument.slice(index + 1);
      if (attachedValue) expanded.push(attachedValue);
      return expanded;
    }
  }
  return expanded;
};
