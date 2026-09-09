import { formatNames, positionalFile } from '@cli/commands/helpers';
import { formatCliError, RequiredHeaderError, withCliErrorStdout } from '@cli/errors';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import { makeDefaultHeaders } from '@helpers/default-headers';
import {
  CsvParseError,
  type CsvTable,
  csvTableFromRecords,
  parseCsv,
  stringifyCsv,
} from '@services/parsing/csv';
import { parseCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

import { parseCsvcutArgs } from './arguments.js';
import { csvcutOutputRow, csvcutSelectedColumns, csvcutStdout } from './projection.js';

type CsvcutArgs = Awaited<ReturnType<typeof parseCsvcutArgs>>;

/**
 * Projects selected CSV columns using buffered command execution.
 *
 * @param {string[]} argv - Raw csvcut arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Projected CSV, warnings, and exit status.
 */
export const csvcut = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvcutArgs(argv);
  return runBufferedCsvcut(args, argv, context);
};

const runBufferedCsvcut = async (
  args: CsvcutArgs,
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
            : csvcutStdout(csvTableFromRecords(error.records, dialect), args),
        stderr: formatCliError(error, { argv, command: 'simple-csv-cut', cwd: context.cwd }),
      };
    }
    throw error;
  }

  if (args.names) {
    return {
      exitCode: 0,
      stdout: formatNames(table.headers, args.zero, args.addBom),
      stderr: '',
    };
  }

  try {
    return {
      exitCode: 0,
      stdout: csvcutStdout(table, args),
      stderr: '',
    };
  } catch (error) {
    if (!args.addBom) {
      throw error;
    }
    return {
      exitCode: 1,
      stdout: '\uFEFF',
      stderr: formatCliError(error, { argv, command: 'simple-csv-cut', cwd: context.cwd }),
    };
  }
};

type CsvcutStreamPreparation =
  | { kind: 'stream'; args: CsvcutArgs; inputFile: string | undefined }
  | { kind: 'buffered'; result: Promise<CliResult> };

/**
 * Projects CSV columns with bounded memory when argument semantics are streamable.
 *
 * Name listing and incompatible header cases use buffered execution.
 *
 * @param {string[]} argv - Raw csvcut arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output channels and completion status.
 */
export const csvcutStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareCsvcutStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: csvcutStreamOutput(preparation, context),
    stderr: csvcutStreamError(preparation),
  };
};

const prepareCsvcutStream = async (
  argv: string[],
  context: CliContext,
): Promise<CsvcutStreamPreparation> => {
  const args = await parseCsvcutArgs(argv);

  if (args.names && args.noHeaderRow) {
    throw withCliErrorStdout(
      new RequiredHeaderError('You cannot use --no-header-row with the -n or --names options.'),
      args.addBom ? '\uFEFF' : '',
    );
  }

  const inputFile = positionalFile(args);
  if (
    !streamSafeEncoding(resolveInputEncoding(args.encoding, context)) ||
    [2, 4, 5].includes(args.quoting ?? 0) ||
    args.skipInitialSpace
  ) {
    return { kind: 'buffered', result: runBufferedCsvcut(args, argv, context) };
  }
  return { kind: 'stream', args, inputFile };
};

async function* csvcutStreamOutput(
  preparation: Promise<CsvcutStreamPreparation>,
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
  if (args.addBom) {
    yield '\uFEFF';
  }
  const dialect = commonDialect({ ...args, stdinTextMode: !inputFile || inputFile === '-' });
  const records = parseCsvRecordStream(
    readCsvInputStream(inputFile, context, args.encoding),
    dialect,
  );
  const iterator = records[Symbol.asyncIterator]();
  try {
    const first = await iterator.next();
    const headers = args.noHeaderRow
      ? makeDefaultHeaders(first.done ? 0 : first.value.length)
      : first.done
        ? []
        : first.value;

    if (args.names) {
      yield formatNames(headers, args.zero, false);
      await iterator.return?.();
      return;
    }

    const selected = csvcutSelectedColumns(headers, args);
    async function* outputRecords(): AsyncIterable<string[]> {
      yield csvcutOutputRow(headers, selected, args, 0, true);
      let rowNumber = 1;
      if (args.noHeaderRow && !first.done) {
        const row = csvcutOutputRow(first.value, selected, args, rowNumber, false);
        const data = args.linenumbers ? row.slice(1) : row;
        if (!args.deleteEmptyRows || data.some((value) => value.length > 0)) {
          yield row;
          rowNumber += 1;
        }
      }
      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        const row = csvcutOutputRow(next.value, selected, args, rowNumber, false);
        const data = args.linenumbers ? row.slice(1) : row;
        if (!args.deleteEmptyRows || data.some((value) => value.length > 0)) {
          yield row;
          rowNumber += 1;
        }
      }
    }

    for await (const record of outputRecords()) {
      yield stringifyCsv([record]);
    }
  } finally {
    await iterator.return?.().catch(() => undefined);
  }
}

async function* csvcutStreamError(
  preparation: Promise<CsvcutStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) {
      yield result.stderr;
    }
  }
}

const parseErrorEmptyStdout = (args: CsvcutArgs): string => {
  return args.addBom ? '\uFEFF' : '';
};
