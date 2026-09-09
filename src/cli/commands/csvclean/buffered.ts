import { positionalFile } from '@cli/commands/helpers';
import { readCommandInput } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { RowChecker } from '@services/cleanup';
import { parseCsv, stringifyCsv } from '@services/parsing/csv';
import { csvDataLineNumbers } from '@services/parsing/csv-line-numbers';

import { parseCsvcleanArgs } from './arguments.js';

type CsvcleanArgs = Awaited<ReturnType<typeof parseCsvcleanArgs>>;

/**
 * Cleans a complete CSV document and returns corrected rows plus error output.
 *
 * Buffered execution supports structural repair options that require table-wide state.
 *
 * @param {string[]} argv - Raw csvclean arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Command status, cleaned CSV, and optional error CSV.
 */
export const csvclean = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvcleanArgs(argv);
  const earlyResult = csvcleanEarlyResult(args);
  if (earlyResult) return earlyResult;
  const inputFile = positionalFile(args);
  const dialect = commonDialect({ ...args, stdinTextMode: !inputFile || inputFile === '-' });
  if (args.noHeaderRow) dialect.noHeaderRow = false;
  const input = await readCommandInput(inputFile, context, args.encoding);
  const table = parseCsv(input, dialect);
  const checker = new RowChecker([table.headers, ...table.rows], {
    lengthMismatch: Boolean(args.lengthMismatch || args.enableAllChecks),
    emptyColumns: Boolean(args.emptyColumns || args.enableAllChecks),
    headerNormalizeSpace: args.headerNormalizeSpace,
    joinShortRows: args.joinShortRows,
    separator: args.separator,
    fillShortRows: args.fillShortRows,
    fillValue: args.fillvalue,
    zeroBased: args.zero,
    omitErrorRows: args.omitErrorRows,
    lineNumbers: csvDataLineNumbers(input, dialect, table.rows.length),
  });
  const headers = checker.columnNames;
  const outputRows: Array<Array<string | null>> = [];
  try {
    for (const row of checker.checkedRows()) outputRows.push(row);
  } catch (error: unknown) {
    if (error instanceof RangeError && error.message === 'list.remove(x): x not in list') {
      return {
        exitCode: 1,
        stdout: stringifyCsv(withLineNumbers([headers, ...outputRows], args), {
          addBom: args.addBom,
        }),
        stderr: 'ValueError: list.remove(x): x not in list\n',
      };
    }
    throw error;
  }

  const errorLabel = csvcleanErrorLabel(args, inputFile);
  const errors: string[][] = [
    errorLabel ? ['label', 'line_number', 'msg', ...headers] : ['line_number', 'msg', ...headers],
  ];
  for (const error of checker.errors) {
    errors.push(
      errorLabel
        ? [errorLabel, String(error.lineNumber), error.msg, ...error.row]
        : [String(error.lineNumber), error.msg, ...error.row],
    );
  }
  return {
    exitCode: errors.length > 1 ? 1 : 0,
    stdout: stringifyCsv(withLineNumbers([headers, ...outputRows], args), { addBom: args.addBom }),
    stderr: errors.length > 1 ? stringifyCsv(withLineNumbers(errors, args)) : '',
  };
};

const csvcleanEarlyResult = (args: CsvcleanArgs): CliResult | undefined => {
  if (args.joinShortRows && args.fillShortRows) {
    return { exitCode: 2, stdout: errorBom(args), stderr: `${joinFillError()}\n` };
  }
  const enabled = Boolean(
    args.lengthMismatch ||
      args.enableAllChecks ||
      args.emptyColumns ||
      args.fillShortRows ||
      args.headerNormalizeSpace ||
      args.joinShortRows,
  );
  return enabled
    ? undefined
    : { exitCode: 2, stdout: errorBom(args), stderr: `${noChecksError()}\n` };
};

const csvcleanErrorLabel = (
  args: CsvcleanArgs,
  inputFile: string | undefined,
): string | undefined => {
  if (!args.label) return undefined;
  if (args.label !== '-') return args.label;
  return inputFile && inputFile !== '-' ? inputFile : 'stdin';
};

const errorBom = (args: CsvcleanArgs): string => (args.addBom ? '\uFEFF' : '');

const withLineNumbers = (
  rows: readonly (readonly unknown[])[],
  args: CsvcleanArgs,
): unknown[][] => {
  if (!args.linenumbers || rows.length === 0) return rows.map((row) => [...row]);
  return [
    ['line_number', ...rows[0]],
    ...rows.slice(1).map((row, index) => [String(index + 1), ...row]),
  ];
};

const usage =
  (): string => `usage: simple-csv-clean [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}]
                [-b] [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-S]
                [-H] [-K SKIP_LINES] [-v] [-l] [--add-bom] [--zero] [-V]
                [--length-mismatch] [--empty-columns] [-a] [--omit-error-rows]
                [--label LABEL] [--header-normalize-space] [--join-short-rows]
                [--separator SEPARATOR] [--fill-short-rows]
                [--fillvalue FILLVALUE]
                [FILE]`;

const noChecksError = (): string => `${usage()}
simple-csv-clean: error: No checks or fixes were enabled. See available options with: simple-csv-clean --help`;
const joinFillError = (): string => `${usage()}
simple-csv-clean: error: The --join-short-rows and --fill-short-rows options are mutually exclusive.`;
