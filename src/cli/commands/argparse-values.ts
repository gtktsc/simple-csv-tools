import { helpTextForCommand } from '@cli/help';
import type { ArgparseOptionInfo, OptionArity } from '@csv-types/argparse';

/**
 * Collects inline and following values consumed by one argparse option.
 *
 * The returned array carries a non-enumerable `consumed` count for caller index updates.
 *
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @param {number} optionIndex - Zero-based position of the option token.
 * @param {object} parsed - Parsed option identity and inline-value state.
 * @param {string} [parsed.option] - Canonical option token when recognized.
 * @param {boolean} parsed.hasInlineValue - Whether the option embeds its first value.
 * @param {OptionArity} arity - Fixed or one-plus value requirement.
 * @returns {string[] & { consumed: number }} Values plus following-token count.
 */
export const argparseValuesForOption = (
  argv: readonly string[],
  optionIndex: number,
  parsed: { option?: string; hasInlineValue: boolean },
  arity: OptionArity,
): string[] & { consumed: number } => {
  const values: string[] = [];
  let consumed = 0;
  const token = argv[optionIndex];

  if (parsed.hasInlineValue) {
    values.push(token.startsWith('--') ? token.slice(token.indexOf('=') + 1) : token.slice(2));
  }

  if (arity.kind === 'plus') {
    while (
      optionIndex + consumed + 1 < argv.length &&
      !isMissingArgparseValue(argv[optionIndex + consumed + 1])
    ) {
      consumed += 1;
      values.push(argv[optionIndex + consumed]);
    }
  } else {
    const remaining = arity.count - values.length;
    for (let offset = 1; offset <= remaining; offset += 1) {
      consumed += 1;
      values.push(argv[optionIndex + offset]);
    }
  }

  Object.defineProperty(values, 'consumed', { value: consumed });
  return values as string[] & { consumed: number };
};

/**
 * Classifies one token as an option, positional value, or option boundary.
 *
 * Negative numeric text remains positional unless explicitly registered as a flag.
 *
 * @param {string} token - Single argument token.
 * @param {ArgparseOptionInfo} info - Manifest-derived command option contract.
 * @returns {{ option?: string; hasInlineValue: boolean; stopOptions: boolean }} Token classification.
 */
export const parseOptionToken = (
  token: string,
  info: ArgparseOptionInfo,
): {
  option?: string;
  hasInlineValue: boolean;
  stopOptions: boolean;
} => {
  if (token === '--') {
    return { hasInlineValue: false, stopOptions: true };
  }
  if (!token.startsWith('-') || token === '-') {
    return { hasInlineValue: false, stopOptions: false };
  }
  if (negativeNumberLike(token) && !info.allowed.has(token)) {
    return { hasInlineValue: false, stopOptions: false };
  }
  if (token.startsWith('--')) {
    const equals = token.indexOf('=');
    return {
      option: equals === -1 ? token : token.slice(0, equals),
      hasInlineValue: equals !== -1,
      stopOptions: false,
    };
  }

  const short = token.slice(0, 2);
  return {
    option: short,
    hasInlineValue: token.length > 2 && info.valueOptions.has(short),
    stopOptions: false,
  };
};

/**
 * Reports whether a one-plus option has an inline or following value.
 *
 * @param {readonly string[]} argv - Normalized argument tokens.
 * @param {number} startIndex - Position where a following value would occur.
 * @param {boolean} hasInlineValue - Whether the option embeds a value.
 * @returns {boolean} Whether the minimum arity is satisfied.
 */
export const hasAtLeastOneArgparseValue = (
  argv: readonly string[],
  startIndex: number,
  hasInlineValue: boolean,
): boolean => {
  if (hasInlineValue) {
    return true;
  }

  const value = argv[startIndex];
  return !isMissingArgparseValue(value);
};

/**
 * Reports whether a token is absent or begins a new argparse option.
 *
 * Dash stdin markers and negative numeric values remain valid option values.
 *
 * @param {string | undefined} value - Candidate following token.
 * @returns {boolean} Whether the current option is missing its next value.
 */
export const isMissingArgparseValue = (value: string | undefined): boolean => {
  if (value === undefined || value === '--') {
    return true;
  }
  if (value === '-') {
    return false;
  }
  if (negativeNumberLike(value)) {
    return false;
  }
  if (!value.startsWith('-')) {
    return false;
  }
  return true;
};

/**
 * Recognizes negative decimal-like tokens that argparse treats as values.
 *
 * @param {string} value - Candidate argument token.
 * @returns {boolean} Whether text begins with a signed Unicode decimal digit.
 */
export const negativeNumberLike = (value: string): boolean => {
  return /^-\.?\p{Decimal_Number}/u.test(value);
};

/**
 * Translates yargs failures to argparse-compatible usage and choice diagnostics.
 *
 * @param {string} command - Canonical public command name.
 * @param {string} message - Original yargs failure text.
 * @param {readonly string[]} argv - Source tokens used to recover original spelling.
 * @returns {string} Translated error or unchanged message when no mapping applies.
 */
export const argparseMessage = (
  command: string,
  message: string,
  argv: readonly string[],
): string => {
  const unknownArguments = unknownArgumentsMessage(command, message, argv);
  if (unknownArguments) {
    return unknownArguments;
  }

  const invalidChoice =
    /^Invalid values:\n[ ]{2}Argument: ([^,]+), Given: ([^,]+), Choices: (.+)$/s.exec(message);
  if (!invalidChoice) {
    return message;
  }

  const option = invalidChoice[1];
  const argument = argumentName(option);
  const usage = helpTextForCommand(command)?.split('\n\n')[0];
  if (!argument || !usage) {
    return message;
  }

  const given = stripYargsChoiceQuotes(invalidChoice[2]);
  const choices = invalidChoice[3]
    .split(', ')
    .map((choice) => `'${stripYargsChoiceQuotes(choice)}'`)
    .join(', ');

  return `${usage}\n${command}: error: argument ${argument}: invalid choice: '${given}' (choose from ${choices})`;
};

const unknownArgumentsMessage = (
  command: string,
  message: string,
  argv: readonly string[],
): string | undefined => {
  const match = /^Unknown arguments?: (.+)$/s.exec(message);
  if (!match) {
    return undefined;
  }

  const usage = helpTextForCommand(command)?.split('\n\n')[0];
  if (!usage) {
    return undefined;
  }

  const rawNames = match[1]
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const nameSet = new Set(rawNames);
  const names = rawNames.filter(
    (name) => !(nameSet.has(kebabCase(name)) && name !== kebabCase(name)),
  );
  const rendered = names.map((name) => unknownArgumentToken(name, argv));
  return `${usage}\n${command}: error: unrecognized arguments: ${rendered.join(' ')}`;
};

const unknownArgumentToken = (name: string, argv: readonly string[]): string => {
  const long = `--${name}`;
  const short = `-${name}`;
  const original = argv.find(
    (value) =>
      value === long || value.startsWith(`${long}=`) || (name.length === 1 && value === short),
  );
  if (original) {
    return original;
  }
  return name.length === 1 ? short : long;
};

const kebabCase = (value: string): string => {
  return value.replace(/[A-Z]/g, (character) => `-${character.toLowerCase()}`);
};

const argumentName = (option: string): string | undefined => {
  if (option === 'dialect') {
    return '-i/--dialect';
  }
  if (option === 'quoting') {
    return '-u/--quoting';
  }
  if (option === 'out-quoting') {
    return '-U/--out-quoting';
  }
  return undefined;
};

const stripYargsChoiceQuotes = (value: string): string => {
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
};

/**
 * Returns arguments before the option-parsing boundary.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {readonly string[]} Original array or prefix ending before `--`.
 */
export const argvBeforeOptionBoundary = (argv: readonly string[]): readonly string[] => {
  const boundary = argv.indexOf('--');
  return boundary === -1 ? argv : argv.slice(0, boundary);
};
