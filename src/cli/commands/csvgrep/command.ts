import { formatNames, positionalFile } from '@cli/commands/helpers';
import { RequiredHeaderError, withCliErrorStdout } from '@cli/errors';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { resolveColumnIds } from '@services/columns';
import { parseCsv, stringifyCsv } from '@services/parsing/csv';
import { withCsvReaderLineNumbers } from '@services/parsing/csv-line-numbers';
import { parseCsvRecordStream, stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { type IndexedFilteringCSVPredicate, rowMatchesPatterns } from '@services/row-filtering';
import { streamSafeEncoding } from '@services/streaming';

import { parseCsvgrepArgs } from './arguments.js';
import { createMatcher } from './matcher.js';

type CsvgrepArgs = Awaited<ReturnType<typeof parseCsvgrepArgs>>;
type Matcher = (value: string) => boolean;

export { rethrowMatchFileReadError } from './matcher.js';

/**
 * Filters a complete CSV table by literal, regex, or match-file criteria.
 *
 * @param {string[]} argv - Raw csvgrep arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Filtered CSV, warnings, and exit status.
 */
export const csvgrep = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvgrepArgs(argv);
  return runBufferedCsvgrep(args, argv, context);
};

const runBufferedCsvgrep = async (
  args: CsvgrepArgs,
  argv: string[],
  context: CliContext,
): Promise<CliResult> => {
  if (args.names && args.noHeaderRow) {
    throw withCliErrorStdout(
      new RequiredHeaderError('You cannot use --no-header-row with the -n or --names options.'),
      args.addBom ? '\uFEFF' : '',
    );
  }

  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  const dialect = commonDialect(csvgrepInputOptions(args, inputFile));
  let table = parseCsv(input, dialect);

  if (args.names) {
    return {
      exitCode: 0,
      stdout: formatNames(table.headers, args.zero, args.addBom),
      stderr: '',
    };
  }

  if (!args.columns) {
    return csvgrepCommandError(args, csvgrepMissingColumnsError());
  }

  if (csvgrepMatcherMissing(args)) {
    return csvgrepCommandError(args, csvgrepMissingMatcherError());
  }

  if (input.length === 0) {
    return { exitCode: 0, stdout: '\n', stderr: '' };
  }

  const matcher = await createMatcher(args, context.cwd);
  if (args.linenumbers) {
    table = withCsvReaderLineNumbers(table, input, dialect);
  }
  const columnIds = resolveColumnIds(
    table.headers,
    args.columns,
    csvgrepColumnOptions(args, table.defaultHeaders),
  );
  const patterns = csvgrepPatterns(columnIds, matcher);
  const matchOptions = { anyMatch: args.anyMatch, inverse: args.invertMatch };
  const filtered = table.rows.filter((row) => rowMatchesPatterns(row, patterns, matchOptions));

  return {
    exitCode: 0,
    stdout: stringifyCsv([table.headers, ...filtered], {
      addBom: args.addBom,
    }),
    stderr: '',
  };
};

const csvgrepInputOptions = (args: CsvgrepArgs, inputFile: string | undefined): CsvgrepArgs => ({
  ...args,
  stdinTextMode: inputFile === undefined || inputFile === '-',
});

const csvgrepMatcherMissing = (args: CsvgrepArgs): boolean =>
  [args.regex, args.match, args.file].every((value) => value === undefined);

const csvgrepColumnOptions = (
  args: CsvgrepArgs,
  defaultHeaders: boolean | undefined,
): { zero?: boolean; columnOffset?: number; defaultHeaders?: boolean } => ({
  zero: args.zero,
  columnOffset: args.linenumbers ? csvgrepLineNumberOffset(args.zero) : undefined,
  defaultHeaders,
});

const csvgrepLineNumberOffset = (zero: boolean | undefined): number => (zero ? -1 : 0);

type CsvgrepStreamPreparation =
  | { kind: 'stream'; args: CsvgrepArgs; inputFile: string | undefined }
  | { kind: 'buffered'; result: Promise<CliResult> };

/**
 * Filters CSV records with bounded memory when argument semantics are streamable.
 *
 * @param {string[]} argv - Raw csvgrep arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output channels and completion status.
 */
export const csvgrepStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareCsvgrepStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: csvgrepStreamOutput(preparation, context),
    stderr: csvgrepStreamError(preparation),
  };
};

const prepareCsvgrepStream = async (
  argv: string[],
  context: CliContext,
): Promise<CsvgrepStreamPreparation> => {
  const args = await parseCsvgrepArgs(argv);
  const inputFile = positionalFile(args);
  const invalid =
    (args.names && args.noHeaderRow) ||
    (!args.names &&
      (!args.columns ||
        (args.regex === undefined && args.match === undefined && args.file === undefined)));
  const unsupported =
    !streamSafeEncoding(resolveInputEncoding(args.encoding, context)) ||
    [2, 4, 5].includes(args.quoting ?? 0) ||
    args.skipInitialSpace ||
    args.linenumbers;
  if (invalid || unsupported) {
    return { kind: 'buffered', result: runBufferedCsvgrep(args, argv, context) };
  }
  return { kind: 'stream', args, inputFile };
};

async function* csvgrepStreamOutput(
  preparation: Promise<CsvgrepStreamPreparation>,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stdout) {
      yield result.stdout;
    }
    return;
  }

  const { args, inputFile } = prepared;
  const dialect = commonDialect({ ...args, stdinTextMode: !inputFile || inputFile === '-' });
  const records = parseCsvRecordStream(
    readCsvInputStream(inputFile, context, args.encoding),
    dialect,
  );
  const iterator = records[Symbol.asyncIterator]();
  try {
    const first = await iterator.next();
    const firstRow = first.done ? undefined : first.value;
    const headers = args.noHeaderRow ? makeDefaultHeaders(firstRow?.length ?? 0) : (firstRow ?? []);

    if (args.names) {
      yield formatNames(headers, args.zero, args.addBom);
      await iterator.return?.();
      return;
    }
    if (!firstRow) {
      yield '\n';
      return;
    }
    const firstRecord = firstRow;

    const matcher = await createMatcher(args, context.cwd);
    const columnIds = resolveColumnIds(headers, args.columns, {
      zero: args.zero,
      defaultHeaders: args.noHeaderRow,
    });
    const patterns = csvgrepPatterns(columnIds, matcher);
    const matchOptions = { anyMatch: args.anyMatch, inverse: args.invertMatch };
    if (args.addBom) {
      yield '\uFEFF';
    }

    async function* outputRecords(): AsyncIterable<string[]> {
      yield headers;
      if (args.noHeaderRow && rowMatchesPatterns(firstRecord, patterns, matchOptions)) {
        yield firstRecord;
      }
      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        if (rowMatchesPatterns(next.value, patterns, matchOptions)) {
          yield next.value;
        }
      }
    }
    yield* stringifyCsvRecordStream(outputRecords());
  } finally {
    await iterator.return?.().catch(() => undefined);
  }
}

async function* csvgrepStreamError(
  preparation: Promise<CsvgrepStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) {
      yield result.stderr;
    }
  }
}

const csvgrepPatterns = (
  columnIds: readonly number[],
  matcher: Matcher | undefined,
): IndexedFilteringCSVPredicate[] => {
  return matcher ? columnIds.map((index) => [index, matcher]) : [];
};

const csvgrepCommandError = (args: CsvgrepArgs, message: string): CliResult => {
  return {
    exitCode: 2,
    stdout: args.addBom ? '\uFEFF' : '',
    stderr: `${message}\n`,
  };
};

const csvgrepMissingColumnsError = (): string => {
  return `usage: simple-csv-grep [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
               [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-S] [-H]
               [-K SKIP_LINES] [-v] [-l] [--add-bom] [--zero] [-V] [-n]
               [-c COLUMNS] [-m PATTERN] [-r REGEX] [-f MATCHFILE] [-i] [-a]
               [FILE]
simple-csv-grep: error: You must specify at least one column to search using the -c option.`;
};

const csvgrepMissingMatcherError = (): string => {
  return `usage: simple-csv-grep [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
               [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-S] [-H]
               [-K SKIP_LINES] [-v] [-l] [--add-bom] [--zero] [-V] [-n]
               [-c COLUMNS] [-m PATTERN] [-r REGEX] [-f MATCHFILE] [-i] [-a]
               [FILE]
simple-csv-grep: error: One of -r, -m or -f must be specified, unless using the -n option.`;
};
