import { readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { TextDecoder } from 'node:util';

import { CliError } from '@cli/errors';
import { helpTextForCommand } from '@cli/help';
import { isNodeError } from '@helpers/node-errors';
import { compileJavaScriptRegex } from '@helpers/regex';

import { parseCsvgrepArgs } from './arguments.js';

type CsvgrepArgs = Awaited<ReturnType<typeof parseCsvgrepArgs>>;
type Matcher = (value: string) => boolean;

const lastOptionValue = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value.at(-1) : value;

/**
 * Builds the selected regex, exact-file, or substring row matcher.
 *
 * Match files are decoded strictly as UTF-8 and compared after trimming line endings.
 *
 * @param {CsvgrepArgs} args - Parsed matcher and encoding options.
 * @param {string} cwd - Working directory used to resolve a match file.
 * @returns {Promise<Matcher | undefined>} Predicate or undefined when no mode is selected.
 * @throws {CliError | Error} When regex or match-file loading fails.
 */
export const createMatcher = async (
  args: CsvgrepArgs,
  cwd: string,
): Promise<Matcher | undefined> => {
  const regexValue = lastOptionValue(args.regex);
  const fileValue = lastOptionValue(args.file);
  const matchValue = lastOptionValue(args.match);
  const comparable = (text: string): string => (args.ignoreCase ? text.toLowerCase() : text);

  if (regexValue) {
    const regex = compileJavaScriptRegex(regexValue, args.ignoreCase);
    return (value) => regex.test(value);
  }

  if (fileValue !== undefined) {
    const path = isAbsolute(fileValue) ? fileValue : resolve(cwd, fileValue);
    const text = await readMatchFile(path, fileValue, args.encoding ?? 'utf-8-sig');
    const lines = text === '' ? [] : text.split('\n');
    if (text.endsWith('\n')) lines.pop();
    const values = new Set(lines.map((line) => comparable(line.trimEnd())));
    return (value) => values.has(comparable(value));
  }

  if (!matchValue) return undefined;
  const text = comparable(matchValue);
  return (value) => comparable(value).includes(text);
};

/**
 * Translates match-file filesystem failures to argparse-compatible diagnostics.
 *
 * @param {unknown} error - Read failure or rejection reason.
 * @param {string} displayPath - User-provided path retained in the message.
 * @returns {never} This function never returns.
 * @throws {CliError | unknown} Normalized path error or original failure.
 */
export const rethrowMatchFileReadError = (error: unknown, displayPath: string): never => {
  if (isNodeError(error) && (error.code === 'ENOENT' || error.code === 'EISDIR')) {
    const errno = error.code === 'ENOENT' ? 2 : 21;
    const message = error.code === 'ENOENT' ? 'No such file or directory' : 'Is a directory';
    const usage = helpTextForCommand('simple-csv-grep')?.split('\n\n')[0] ?? '';
    throw new CliError(
      `${usage}\nsimple-csv-grep: error: argument -f/--file: can't open '${displayPath}': [Errno ${errno}] ${message}: '${displayPath}'`,
      2,
      { cause: error },
    );
  }
  throw error;
};

const readMatchFile = async (
  path: string,
  displayPath: string,
  displayEncoding: string,
): Promise<string> => {
  let buffer: Buffer;
  try {
    buffer = await readFile(path);
  } catch (error) {
    return rethrowMatchFileReadError(error, displayPath);
  }

  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer);
  } catch (error) {
    throw new Error(
      `Your file is not "${displayEncoding}" encoded. Please specify the correct encoding with the --encoding flag. Use the -v flag to see the complete error.`,
      { cause: error },
    );
  }
};
