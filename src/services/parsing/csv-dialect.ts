import type { CsvDialectOptions, CsvWriteOptions } from '@csv-types/csv';
import { resolveDelimiter } from '@services/parsing/csv-sniff';

/**
 * Validates reader dialect options before parsing begins.
 *
 * Character, quoting, and collision failures produce specific dialect diagnostics.
 *
 * @param {CsvDialectOptions} options - Reader dialect configuration to validate.
 * @returns {void}
 * @throws {Error} When a dialect value cannot represent a readable CSV dialect.
 */
export const validateCsvReadDialect = (options: CsvDialectOptions): void => {
  const delimiter = resolveDelimiter(options);
  validateCsvCharacter('delimiter', delimiter, false);
  validateCsvCharacter('escapechar', options.escapechar, true);
  validateCsvCharacter('quotechar', options.quotechar, true);
  validateCsvQuoting(options.quoting);

  const quotechar = options.quotechar ?? '"';
  validateCsvReadCharacter('delimiter', delimiter, true);
  validateCsvReadCharacter('escapechar', options.escapechar, !options.skipInitialSpace);
  validateCsvReadCharacter('quotechar', quotechar, !options.skipInitialSpace);
  validateDistinctCsvCharacters('delimiter', 'escapechar', delimiter, options.escapechar);
  validateDistinctCsvCharacters('delimiter', 'quotechar', delimiter, quotechar);
  validateDistinctCsvCharacters('escapechar', 'quotechar', options.escapechar, quotechar);
};

const validateCsvQuoting = (quoting: unknown): void => {
  if (quoting === undefined) {
    return;
  }
  if (typeof quoting !== 'number' || !Number.isInteger(quoting)) {
    const typeName =
      quoting === null
        ? 'NoneType'
        : typeof quoting === 'number'
          ? 'float'
          : typeof quoting === 'boolean'
            ? 'bool'
            : typeof quoting === 'string'
              ? 'str'
              : typeof quoting;
    throw new Error(`TypeError: "quoting" must be an integer, not ${typeName}`);
  }
  if (![0, 1, 2, 3, 4, 5].includes(quoting)) {
    throw new Error('TypeError: bad "quoting" value');
  }
};

/**
 * Validates writer dialect options before any output is produced.
 *
 * @param {CsvWriteOptions} options - Writer dialect configuration to validate.
 * @returns {void}
 * @throws {Error} When characters collide or a quoting mode is unsupported.
 */
export const validateWriteDialect = (options: CsvWriteOptions): void => {
  const delimiter = options.delimiter ?? ',';
  const quotechar = options.quotechar ?? '"';
  const recordDelimiter = options.recordDelimiter ?? '\n';

  validateCsvCharacter('delimiter', delimiter, false);
  validateCsvCharacter('escapechar', options.escapechar, true);
  validateCsvCharacter('quotechar', options.quotechar, true);

  if (options.quoting !== undefined && ![0, 1, 2, 3, 4, 5].includes(options.quoting)) {
    throw new Error('TypeError: bad "quoting" value');
  }

  validateCsvWriteCharacter('delimiter', delimiter, recordDelimiter);
  validateCsvWriteCharacter('escapechar', options.escapechar, recordDelimiter);
  validateCsvWriteCharacter('quotechar', quotechar, recordDelimiter);
  validateDistinctCsvCharacters('delimiter', 'escapechar', delimiter, options.escapechar);
  validateDistinctCsvCharacters('delimiter', 'quotechar', delimiter, quotechar);
  validateDistinctCsvCharacters('escapechar', 'quotechar', options.escapechar, quotechar);
};

const validateCsvCharacter = (
  name: 'delimiter' | 'quotechar' | 'escapechar',
  value: string | undefined,
  allowNone: boolean,
): void => {
  if (value === undefined || Array.from(value).length === 1) {
    return;
  }

  const suffix = allowNone ? ' or None' : '';
  throw new Error(
    `TypeError: "${name}" must be a unicode character${suffix}, not a string of length ${Array.from(value).length}`,
  );
};

const validateCsvReadCharacter = (
  name: 'delimiter' | 'quotechar' | 'escapechar',
  value: string | undefined,
  allowSpace: boolean,
): void => {
  if (value === '\r' || value === '\n' || (!allowSpace && value === ' ')) {
    throw new Error(`ValueError: bad ${name} value`);
  }
};

const validateCsvWriteCharacter = (
  name: 'delimiter' | 'quotechar' | 'escapechar',
  value: string | undefined,
  recordDelimiter: string,
): void => {
  if (value === '\r' || value === '\n') {
    throw new Error(`ValueError: bad ${name} value`);
  }
  if (value !== undefined && recordDelimiter.includes(value)) {
    throw new Error(`ValueError: bad ${name} or lineterminator value`);
  }
};

const validateDistinctCsvCharacters = (
  firstName: 'delimiter' | 'quotechar' | 'escapechar',
  secondName: 'delimiter' | 'quotechar' | 'escapechar',
  first: string | undefined,
  second: string | undefined,
): void => {
  if (first !== undefined && first === second) {
    throw new Error(`ValueError: bad ${firstName} or ${secondName} value`);
  }
};
