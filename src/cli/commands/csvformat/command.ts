import { positionalFile } from '@cli/commands/helpers';
import { formatCliError } from '@cli/errors';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { escapeFormula } from '@services/csv-cells';
import {
  CsvParseError,
  type CsvTable,
  csvTableFromRecords,
  CsvWriteError,
  type CsvWriteOptions,
  parseCsv,
  stringifyCsv,
  valueAt,
} from '@services/parsing/csv';
import { parseCsvRecordStream, stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

import { parseCsvformatArgs } from './arguments.js';
import {
  applyCsvformatLineNumbers,
  quoteNonnumericCsvformatRows,
  quoteNonnumericOutputRows,
} from './numeric-formatting.js';

type CsvformatArgs = Awaited<ReturnType<typeof parseCsvformatArgs>>;

/**
 * Rewrites a complete CSV document using the requested output dialect.
 *
 * @param {string[]} argv - Raw csvformat arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Reformatted CSV, warnings, and exit status.
 */
export const csvformat = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvformatArgs(argv);
  return runBufferedCsvformat(args, argv, context);
};

const runBufferedCsvformat = async (
  args: CsvformatArgs,
  argv: string[],
  context: CliContext,
): Promise<CliResult> => {
  const writerValidationResult = csvformatWriterValidationResult(args, argv, context);
  if (writerValidationResult) {
    return writerValidationResult;
  }
  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  if (input.length === 0) {
    return { exitCode: 0, stdout: '', stderr: '' };
  }
  const dialect = commonDialect({ ...args, stdinTextMode: !inputFile || inputFile === '-' });
  let table: CsvTable;
  try {
    table = parseCsv(input, dialect);
  } catch (error) {
    if (error instanceof CsvParseError) {
      return {
        exitCode: 1,
        stdout:
          error.records.length === 0
            ? parseErrorEmptyStdout(args)
            : csvformatStdout(csvTableFromRecords(error.records, dialect), args),
        stderr: formatCliError(error, { argv, command: 'simple-csv-format', cwd: context.cwd }),
      };
    }
    throw error;
  }
  try {
    return {
      exitCode: 0,
      stdout: csvformatStdout(table, args),
      stderr: '',
    };
  } catch (error) {
    if (!args.addBom) {
      if (error instanceof CsvWriteError) {
        return {
          exitCode: 1,
          stdout: error.output,
          stderr: formatCliError(error, { argv, command: 'simple-csv-format', cwd: context.cwd }),
        };
      }
      throw error;
    }
    return {
      exitCode: 1,
      stdout: error instanceof CsvWriteError ? error.output : '\uFEFF',
      stderr: formatCliError(error, { argv, command: 'simple-csv-format', cwd: context.cwd }),
    };
  }
};

type CsvformatStreamPreparation =
  | { kind: 'stream'; args: CsvformatArgs; inputFile: string | undefined }
  | { kind: 'buffered'; result: Promise<CliResult> };

/**
 * Rewrites CSV records with bounded memory when writer semantics support streaming.
 *
 * Modes requiring whole-table inference use buffered execution.
 *
 * @param {string[]} argv - Raw csvformat arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output channels and completion status.
 */
export const csvformatStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareCsvformatStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: csvformatStreamOutput(preparation, context),
    stderr: csvformatStreamError(preparation),
  };
};

const prepareCsvformatStream = async (
  argv: string[],
  context: CliContext,
): Promise<CsvformatStreamPreparation> => {
  const args = await parseCsvformatArgs(argv);
  const writerValidationResult = csvformatWriterValidationResult(args, argv, context);
  if (writerValidationResult) {
    return { kind: 'buffered', result: Promise.resolve(writerValidationResult) };
  }
  const inputFile = positionalFile(args);
  const unsupportedQuoting =
    [2, 4, 5].includes(args.quoting ?? 0) || [2, 3, 4, 5].includes(args.outQuoting ?? 0);
  if (
    !streamSafeEncoding(resolveInputEncoding(args.encoding, context)) ||
    unsupportedQuoting ||
    args.skipInitialSpace ||
    args.transpose ||
    args.outNoDoublequote
  ) {
    return { kind: 'buffered', result: runBufferedCsvformat(args, argv, context) };
  }
  return { kind: 'stream', args, inputFile };
};

async function* csvformatStreamOutput(
  preparation: Promise<CsvformatStreamPreparation>,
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
  const iterator = records[Symbol.asyncIterator]() as AsyncIterator<string[], void>;
  try {
    const first = await iterator.next();
    if (first.done) {
      return;
    }
    const firstRecord = first.value;

    const headers = args.noHeaderRow ? makeDefaultHeaders(firstRecord.length) : firstRecord;
    if (args.addBom) {
      yield '\uFEFF';
    }

    async function* outputRecords(): AsyncIterable<string[]> {
      let outputIndex = args.skipHeader ? 1 : 0;
      const emit = (source: readonly string[]): string[] => {
        const row = args.escapeFormulas ? source.map(escapeFormula) : source;
        if (!args.linenumbers) {
          return [...row];
        }
        const line = outputIndex === 0 ? 'line_number' : String(outputIndex);
        return [line, ...row];
      };
      if (!args.skipHeader) {
        yield emit(headers);
        outputIndex += 1;
      }
      if (args.noHeaderRow) {
        yield emit(firstRecord);
        outputIndex += 1;
      }
      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        yield emit(next.value);
        outputIndex += 1;
      }
    }

    yield* stringifyCsvRecordStream(outputRecords(), csvformatStreamWriterOptions(args));
  } finally {
    await iterator.return?.().catch(() => undefined);
  }
}

async function* csvformatStreamError(
  preparation: Promise<CsvformatStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) {
      yield result.stderr;
    }
  }
}

const csvformatStreamWriterOptions = (
  args: CsvformatArgs,
): {
  delimiter: string;
  quote: string | false;
  quoted: boolean;
  quoted_empty: boolean;
  quoted_match: string[];
  escape?: string;
  record_delimiter?: string;
} => {
  const recordDelimiter = args.outAsv ? '\x1e' : (args.outLineterminator ?? '\n');
  const quotedMatch = new Set(['\r', '\n']);
  for (const character of recordDelimiter) {
    quotedMatch.add(character);
  }
  return {
    delimiter: args.outAsv ? '\x1f' : args.outTabs ? '\t' : (args.outDelimiter ?? ','),
    quote: args.outQuoting === 3 ? false : (args.outQuotechar ?? '"'),
    quoted: args.outQuoting === 1,
    quoted_empty: args.outQuoting === 1 || args.outQuoting === 2,
    quoted_match: Array.from(quotedMatch),
    escape: args.outEscapechar,
    record_delimiter: args.outAsv ? '\x1e' : args.outLineterminator,
  };
};

const parseErrorEmptyStdout = (args: CsvformatArgs): string => {
  return args.addBom ? '\uFEFF' : '';
};

const csvformatStdout = (source: CsvTable, args: CsvformatArgs): string => {
  const table = args.transpose ? transposedTable(source, args) : source;
  const quoteNonnumeric =
    args.outQuoting === 2
      ? quoteNonnumericCsvformatRows(table.headers, table.rows, args)
      : undefined;
  const csvRows = quoteNonnumeric
    ? quoteNonnumeric.rows
    : args.skipHeader
      ? table.rows.map((row) => [...row])
      : [table.headers, ...table.rows].map((row) => [...row]);
  const rows = applyCsvformatLineNumbers(csvRows, Boolean(args.linenumbers), !args.skipHeader);
  const outputRows = quoteNonnumeric
    ? quoteNonnumericOutputRows(rows, quoteNonnumeric.columnTypes, args)
    : rows;

  return stringifyCsv(
    args.escapeFormulas
      ? outputRows.map((row) =>
          row.map((cell) => (typeof cell === 'string' ? escapeFormula(cell) : cell)),
        )
      : outputRows,
    csvformatWriteOptions(args),
  );
};

const transposedTable = (table: CsvTable, args: CsvformatArgs): CsvTable => {
  const source = args.skipHeader ? table.rows : [table.headers, ...table.rows];
  const width = source.reduce((widest, row) => Math.max(widest, row.length), 0);
  const rows = Array.from({ length: width }, (_, column) =>
    source.map((row) => valueAt(row, column)),
  );
  // With --skip-header the names are never written; they only give the width.
  return args.skipHeader
    ? { headers: source.map(() => ''), rows }
    : { headers: rows[0] ?? [], rows: rows.slice(1) };
};

const csvformatWriteOptions = (args: CsvformatArgs): CsvWriteOptions => {
  return {
    delimiter: args.outAsv ? '\x1f' : args.outTabs ? '\t' : (args.outDelimiter ?? ','),
    quotechar: args.outQuotechar,
    quoting: args.outQuoting,
    doublequote: args.outNoDoublequote ? false : undefined,
    escapechar: args.outEscapechar,
    recordDelimiter: args.outAsv ? '\x1e' : args.outLineterminator,
    addBom: args.addBom,
  };
};

const csvformatWriterValidationResult = (
  args: CsvformatArgs,
  argv: readonly string[],
  context: CliContext,
): CliResult | undefined => {
  try {
    stringifyCsv([], csvformatWriteOptions(args));
    return undefined;
  } catch (error) {
    return {
      exitCode: 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: formatCliError(error, { argv, command: 'simple-csv-format', cwd: context.cwd }),
    };
  }
};
