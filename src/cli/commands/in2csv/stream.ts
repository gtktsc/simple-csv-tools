import {
  FixedWidthDecodeError,
  fixedWidthEncodingSupportsStrictStreaming,
  FixedWidthError,
  fixedWidthRowsAsync,
} from '@adapters/convert';
import { readRawInputStream } from '@adapters/io';
import { normalizeTypedHeaders, positionalFile } from '@cli/commands/helpers';
import { parseIn2csvArgs } from '@cli/commands/in2csv/args';
import { in2csv } from '@cli/commands/in2csv/command';
import { resolveIn2csvFormat } from '@cli/commands/in2csv/dispatch';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect, lastOptionValue } from '@cli/options';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import type { In2csvArgs } from '@csv-types/in2csv';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { stringifyCsv } from '@services/parsing/csv';
import { parseCsvRecordStream, stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

type In2csvStreamPreparation =
  | { kind: 'csv'; args: In2csvArgs; inputFile: string | undefined }
  | { kind: 'fixed'; args: In2csvArgs; inputFile: string | undefined; schema: string }
  | { kind: 'buffered'; result: Promise<CliResult> };

type DeferredText = {
  promise: Promise<string>;
  resolve: (value: string) => void;
};

/**
 * Streams safe CSV and fixed-width conversions, buffering formats that need random access.
 *
 * @param {string[]} argv - Raw in2csv arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy CSV, diagnostics, and eventual exit status.
 */
export const in2csvStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareIn2csvStream(argv, context);
  const warning = deferredText();
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: in2csvStreamOutput(preparation, warning, context),
    stderr: in2csvStreamError(preparation, warning),
  };
};

const prepareIn2csvStream = async (
  argv: string[],
  context: CliContext,
): Promise<In2csvStreamPreparation> => {
  const args = await parseIn2csvArgs(argv);
  const inputFile = positionalFile(args);
  const format = resolveIn2csvFormat(args, inputFile);
  if (in2csvCsvIsStreamable(format, args, context)) return { kind: 'csv', args, inputFile };
  const encoding = in2csvEncoding(args, context);
  if (in2csvFixedIsStreamable(format, args, encoding)) {
    const schema = await readCommandInput(args.schema, context, encoding);
    return { kind: 'fixed', args, inputFile, schema };
  }
  return { kind: 'buffered', result: in2csv(argv, context) };
};

const in2csvCsvIsStreamable = (
  format: string | undefined,
  args: In2csvArgs,
  context: CliContext,
): boolean => {
  const sniffLimit = lastOptionValue(args.snifflimit) ?? lastOptionValue(args.sniffLimit);
  const skipInitialSpace =
    lastOptionValue(args.skipInitialSpace) ?? lastOptionValue(args.skipinitialspace);
  return (
    format === 'csv' &&
    args.noInference === true &&
    sniffLimit === 0 &&
    streamSafeEncoding(resolveInputEncoding(args.encoding, context)) &&
    ![2, 4, 5].includes(args.quoting ?? 0) &&
    !skipInitialSpace &&
    !args.names &&
    !args.writeSheets &&
    !args.sheet
  );
};

const in2csvFixedIsStreamable = (
  format: string | undefined,
  args: In2csvArgs,
  encoding: string,
): args is In2csvArgs & { schema: string } =>
  format === 'fixed' &&
  Boolean(args.schema) &&
  !args.names &&
  !args.writeSheets &&
  !args.sheet &&
  fixedWidthEncodingSupportsStrictStreaming(encoding);

async function* in2csvStreamOutput(
  preparation: Promise<In2csvStreamPreparation>,
  warning: DeferredText,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    warning.resolve('');
    if (result.stdout) yield result.stdout;
    return;
  }

  try {
    if (prepared.kind === 'fixed') {
      yield* fixedWidthStreamOutput(prepared, context);
      warning.resolve('');
      return;
    }
    yield* csvStreamOutput(prepared, warning, context);
  } catch (error) {
    warning.resolve('');
    throw normalizeIn2csvStreamError(error);
  }
}

async function* fixedWidthStreamOutput(
  prepared: Extract<In2csvStreamPreparation, { kind: 'fixed' }>,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const { args, inputFile } = prepared;
  if (args.addBom) yield '\uFEFF';
  const encoding = in2csvEncoding(args, context);
  const rows = fixedWidthRowsAsync(
    readRawInputStream(inputFile, {
      cwd: context.cwd,
      stdin: context.stdin,
      stdinBuffer: context.stdinBuffer,
      readStdin: context.readStdin,
      readStdinBuffer: context.readStdinBuffer,
      readStdinStream: context.readStdinStream,
      encoding,
      stripNullBytes: false,
    }),
    prepared.schema,
    {
      encoding,
      skipLines: args.skipLines,
      stripNullCharacters: Boolean(inputFile && inputFile !== '-'),
    },
  );
  for await (const row of rows) yield stringifyCsv([row]);
}

async function* csvStreamOutput(
  prepared: Extract<In2csvStreamPreparation, { kind: 'csv' }>,
  warning: DeferredText,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const { args, inputFile } = prepared;
  const records = parseCsvRecordStream(
    readCsvInputStream(inputFile, context, args.encoding),
    commonDialect({ ...args, stdinTextMode: !inputFile || inputFile === '-' }),
  );
  const iterator = records[Symbol.asyncIterator]();
  try {
    const first = await iterator.next();
    const rawHeaders = args.noHeaderRow
      ? makeDefaultHeaders(first.done ? 0 : first.value.length)
      : first.done
        ? []
        : first.value;
    const normalized = normalizeTypedHeaders(rawHeaders, context.cwd);
    warning.resolve(normalized.stderr);
    if (args.addBom) yield '\uFEFF';
    yield* stringifyCsvRecordStream(
      normalizedCsvRecords(iterator, first, normalized.headers, args),
    );
  } finally {
    await iterator.return?.().catch(() => undefined);
  }
}

async function* normalizedCsvRecords(
  iterator: AsyncIterator<string[]>,
  first: IteratorResult<string[]>,
  headers: readonly string[],
  args: In2csvArgs,
): AsyncIterable<string[]> {
  yield args.linenumbers ? ['line_number', ...headers] : [...headers];
  let rowIndex = 0;
  const emit = (row: string[]): string[] => {
    if (row.length > headers.length) {
      throw new Error(
        `ValueError: Row ${rowIndex} has ${row.length} values, but Table only has ${headers.length} columns.`,
      );
    }
    rowIndex += 1;
    return args.linenumbers ? [String(rowIndex), ...row] : row;
  };
  if (args.noHeaderRow && !first.done) yield emit(first.value);
  for (;;) {
    const next = await iterator.next();
    if (next.done) break;
    yield emit(next.value);
  }
}

const normalizeIn2csvStreamError = (error: unknown): unknown => {
  if (error instanceof FixedWidthDecodeError) {
    return new Error(
      `Your file is not "${error.encoding}" encoded. Please specify the correct encoding with the --encoding flag. Use the -v flag to see the complete error.`,
      { cause: error },
    );
  }
  if (error instanceof FixedWidthError) {
    return new Error(`ValueError: ${error.message}`, { cause: error });
  }
  return error;
};

async function* in2csvStreamError(
  preparation: Promise<In2csvStreamPreparation>,
  warning: DeferredText,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'fixed') return;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) yield result.stderr;
    return;
  }
  const message = await warning.promise;
  if (message) yield message;
}

const deferredText = (): DeferredText => {
  let resolve!: (value: string) => void;
  const promise = new Promise<string>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
};

const in2csvEncoding = (args: In2csvArgs, context: CliContext): string => {
  return resolveInputEncoding(args.encoding, context);
};
