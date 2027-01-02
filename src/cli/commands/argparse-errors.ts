import {
  argparseValuesForOption,
  hasAtLeastOneArgparseValue,
  isMissingArgparseValue,
  parseOptionToken,
} from '@cli/commands/argparse-values';
import type { ArgparseChoice, ArgparseOptionInfo } from '@csv-types/argparse';
import { stringRepr } from '@helpers/value-repr';
import { normalizeIntegerText as normalizeIntText } from '@services/inference/number-format';

/**
 * Finds the first option lacking its required fixed or one-plus value count.
 *
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string | undefined} Argparse error detail, or undefined when complete.
 */
export const missingValueError = (
  info: ArgparseOptionInfo,
  argv: readonly string[],
): string | undefined => {
  for (let index = 0; index < argv.length; index += 1) {
    const parsed = parseOptionToken(argv[index], info);
    if (parsed.stopOptions) {
      return undefined;
    }
    if (!parsed.option) {
      continue;
    }

    const valueInfo = info.valueOptions.get(parsed.option);
    if (!valueInfo) {
      continue;
    }

    const remaining =
      valueInfo.arity.kind === 'fixed'
        ? valueInfo.arity.count - (parsed.hasInlineValue ? 1 : 0)
        : parsed.hasInlineValue
          ? 0
          : 1;

    if (valueInfo.arity.kind === 'plus') {
      if (!hasAtLeastOneArgparseValue(argv, index + 1, parsed.hasInlineValue)) {
        return `argument ${valueInfo.display}: expected at least one argument`;
      }
      continue;
    }

    for (let offset = 1; offset <= remaining; offset += 1) {
      if (isMissingArgparseValue(argv[index + offset])) {
        const plural = remaining === 1 ? 'one argument' : `${valueInfo.arity.count} arguments`;
        return `argument ${valueInfo.display}: expected ${plural}`;
      }
    }
    index += Math.max(0, remaining);
  }

  return undefined;
};

/**
 * Finds the first integer or choice value rejected by the argparse contract.
 *
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string | undefined} Argparse error detail, or undefined when valid.
 */
export const invalidValueError = (
  info: ArgparseOptionInfo,
  argv: readonly string[],
): string | undefined => {
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const parsed = parseOptionToken(token, info);
    if (parsed.stopOptions) {
      return undefined;
    }
    if (!parsed.option) {
      continue;
    }

    const valueInfo = info.valueOptions.get(parsed.option);
    if (!valueInfo) {
      continue;
    }

    const values = argparseValuesForOption(argv, index, parsed, valueInfo.arity);
    const comparableValues =
      valueInfo.valueKind === 'int' ? values.map((value) => normalizeIntText(value)) : values;
    if (valueInfo.valueKind === 'int') {
      const invalidIndex = comparableValues.findIndex((value) => value === undefined);
      if (invalidIndex !== -1) {
        return `argument ${valueInfo.display}: invalid int value: ${stringRepr(values[invalidIndex])}`;
      }
    }
    if (valueInfo.choices) {
      const invalidIndex = comparableValues.findIndex(
        (value) => !valueInfo.choices?.some((choice) => String(choice) === value),
      );
      if (invalidIndex !== -1) {
        const rendered = comparableValues[invalidIndex] ?? values[invalidIndex];
        return `argument ${valueInfo.display}: invalid choice: '${rendered}' (choose from ${valueInfo.choices.map(choice).join(', ')})`;
      }
    }

    index += Math.max(0, values.consumed);
  }

  return undefined;
};

/**
 * Quotes an argparse choice using Python single-quote escaping.
 *
 * @param {ArgparseChoice} value - String, numeric, or boolean choice value.
 * @returns {string} Display text used inside argparse choice lists.
 */
export const choice = (value: ArgparseChoice): string => {
  const text = typeof value === 'string' ? value : value.toString();
  return `'${text.replaceAll("'", "\\'")}'`;
};

/**
 * Detects explicit `=value` syntax applied to a flag-only option.
 *
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string | undefined} Argparse error detail, or undefined when absent.
 */
export const explicitBooleanValueError = (
  info: ArgparseOptionInfo,
  argv: readonly string[],
): string | undefined => {
  for (const token of argv) {
    if (token === '--') {
      return undefined;
    }

    const parsed = parseOptionToken(token, info);
    if (
      !parsed.option ||
      !info.allowed.has(parsed.option) ||
      info.valueOptions.has(parsed.option)
    ) {
      continue;
    }

    let value: string | undefined;
    if (token.startsWith('--') && token.includes('=')) {
      value = token.slice(token.indexOf('=') + 1);
    }
    if (value !== undefined) {
      return `argument ${info.displays.get(parsed.option) as string}: ignored explicit argument '${value}'`;
    }
  }

  return undefined;
};

/**
 * Detects the first unsupported flag inside a compact short-option cluster.
 *
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string | undefined} Argparse error detail, or undefined when valid.
 */
export const shortClusterError = (
  info: ArgparseOptionInfo,
  argv: readonly string[],
): string | undefined => {
  for (const token of argv) {
    if (token === '--') {
      return undefined;
    }
    if (!/^-[^-].{2,}/.test(token) || parseOptionToken(token, info).option === undefined) {
      continue;
    }

    for (let index = 1; index < token.length; index += 1) {
      const option = `-${token.charAt(index)}`;
      if (!info.allowed.has(option)) {
        return `unrecognized arguments: -${token.slice(index)}`;
      }
    }
  }

  return undefined;
};

/**
 * Collects unsupported options and positional arguments beyond command capacity.
 *
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @returns {string[]} Unknown tokens in source order.
 */
export const unknownArguments = (info: ArgparseOptionInfo, argv: readonly string[]): string[] => {
  const unknown: string[] = [];
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const parsed = parseOptionToken(token, info);
    if (parsed.stopOptions) {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!parsed.option) {
      positionals.push(token);
      continue;
    }
    if (!info.allowed.has(parsed.option)) {
      unknown.push(token);
      continue;
    }

    const valueInfo = info.valueOptions.get(parsed.option);
    if (!valueInfo) {
      continue;
    }

    if (valueInfo.arity.kind === 'plus') {
      if (!parsed.hasInlineValue) {
        while (index + 1 < argv.length && !isMissingArgparseValue(argv[index + 1])) {
          index += 1;
        }
      }
      continue;
    }

    index += Math.max(0, valueInfo.arity.count - (parsed.hasInlineValue ? 1 : 0));
  }

  if (Number.isFinite(info.maxPositionals) && positionals.length > info.maxPositionals) {
    unknown.push(...positionals.slice(info.maxPositionals));
  }

  return unknown;
};
