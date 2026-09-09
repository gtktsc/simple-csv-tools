import { positionalFile } from '@cli/commands/helpers';
import { readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliChunk, CliContext, CliResult, CliStreamResult } from '@cli/run';
import { normalizeSplitWhitespace } from '@helpers/whitespace';
import { AsyncChannel } from '@services/async-channel';
import {
  normalizeCsvStreamRecord,
  parseCsvRecordInfoStream,
  stringifyCsvRecordStream,
} from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

import { parseCsvcleanArgs } from './arguments.js';
import { csvclean } from './buffered.js';

type CsvcleanArgs = Awaited<ReturnType<typeof parseCsvcleanArgs>>;
type StreamLifecycle = 'pending' | 'active' | 'abandoned';
type StreamName = 'stdout' | 'stderr';
type StreamSink = {
  name: StreamName;
  channel: AsyncChannel<string[]>;
  lifecycle: StreamLifecycle;
  pendingRecords: number;
  abandonment?: 'consumer-stopped' | 'replay-buffer';
};
type StreamState = {
  args: CsvcleanArgs;
  output: StreamSink;
  errors: StreamSink;
  completion: Promise<number>;
  input: AbortController;
};
type StreamPreparation =
  | { kind: 'stream'; state: StreamState }
  | { kind: 'buffered'; result: Promise<CliResult> };

const pendingReplayLimit = 64;

/**
 * Runs csvclean with bounded-memory record streaming when selected checks permit it.
 *
 * Unsupported repair modes use buffered execution while retaining output contracts.
 *
 * @param {string[]} argv - Raw csvclean arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy stdout/stderr channels and completion status.
 */
export const csvcleanStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered'
        ? (await prepared.result).exitCode
        : (await prepared.state.completion) > 0
          ? 1
          : 0,
    ),
    stdout: ownedSink(streamOutput(preparation), preparation, 'output'),
    stderr: ownedSink(streamErrors(preparation), preparation, 'errors'),
  };
};

const ownedSink = (
  chunks: AsyncGenerator<CliChunk, void>,
  preparation: Promise<StreamPreparation>,
  name: 'output' | 'errors',
): AsyncIterable<CliChunk> => {
  const abandon = async (): Promise<void> => {
    const prepared = await preparation;
    if (prepared.kind === 'buffered') return;
    const state = prepared.state;
    abandonSink(state[name], 'consumer-stopped');
    if (!hasConsumers(state.output, state.errors)) {
      state.input.abort();
      await state.completion;
    }
  };
  const close = async (
    action: () => Promise<IteratorResult<CliChunk, void>>,
  ): Promise<IteratorResult<CliChunk, void>> => {
    try {
      await abandon();
    } catch (error) {
      await chunks.return().catch(() => undefined);
      throw error;
    }
    return action();
  };
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => chunks.next(),
      return: () => close(() => chunks.return()),
      throw: (error: unknown) => close(() => chunks.throw(error)),
    }),
  };
};

const prepareStream = async (argv: string[], context: CliContext): Promise<StreamPreparation> => {
  const args = await parseCsvcleanArgs(argv);
  return isStreamable(args, context)
    ? { kind: 'stream', state: startStream(args, context) }
    : { kind: 'buffered', result: csvclean(argv, context) };
};

const isStreamable = (args: CsvcleanArgs, context: CliContext): boolean =>
  !(args.joinShortRows && args.fillShortRows) &&
  hasCheckOrFix(args) &&
  !streamUnsupported(args, context);

const hasCheckOrFix = (args: CsvcleanArgs): boolean =>
  Boolean(
    args.lengthMismatch ||
      args.enableAllChecks ||
      args.emptyColumns ||
      args.fillShortRows ||
      args.headerNormalizeSpace ||
      args.joinShortRows,
  );

const streamUnsupported = (args: CsvcleanArgs, context: CliContext): boolean =>
  Boolean(
    args.emptyColumns ||
      args.enableAllChecks ||
      args.joinShortRows ||
      !streamSafeEncoding(resolveInputEncoding(args.encoding, context)) ||
      [2, 4, 5].includes(args.quoting ?? 0) ||
      args.skipInitialSpace ||
      args.skipinitialspace,
  );

const startStream = (args: CsvcleanArgs, context: CliContext): StreamState => {
  const output = streamSink('stdout');
  const errors = streamSink('stderr');
  const input = new AbortController();
  const completion = produceRows(args, context, output, errors, input.signal).catch(
    (error: unknown) => {
      if (isInputCancellation(error, input.signal)) return 1;
      output.channel.fail(error);
      errors.channel.fail(error);
      throw error;
    },
  );
  return { args, output, errors, completion, input };
};

const streamSink = (name: StreamName): StreamSink => ({
  name,
  channel: new AsyncChannel<string[]>(),
  lifecycle: 'pending',
  pendingRecords: 0,
});

const produceRows = async (
  args: CsvcleanArgs,
  context: CliContext,
  output: StreamSink,
  errors: StreamSink,
  signal: AbortSignal,
): Promise<number> => {
  const inputFile = positionalFile(args);
  const dialect = commonDialect({
    ...args,
    noHeaderRow: false,
    stdinTextMode: !inputFile || inputFile === '-',
  });
  const records = parseCsvRecordInfoStream(
    readCsvInputStream(inputFile, context, args.encoding, signal),
    dialect,
  );
  const iterator = records[Symbol.asyncIterator]();
  try {
    const first = await iterator.next();
    let headers = first.done
      ? []
      : normalizeCsvStreamRecord(first.value.record, dialect.stdinTextMode);
    if (args.headerNormalizeSpace) headers = headers.map(normalizeSplitWhitespace);
    const width = headers.length;
    await pushRow(output, args.linenumbers ? ['line_number', ...headers] : headers);
    const errorLabel = resolveErrorLabel(args, inputFile);
    const errorHeaders = errorLabel
      ? ['label', 'line_number', 'msg', ...headers]
      : ['line_number', 'msg', ...headers];
    let outputCount = 0;
    let errorCount = 0;
    while (hasConsumers(output, errors)) {
      const next = await iterator.next();
      if (next.done) break;
      const original = normalizeCsvStreamRecord(next.value.record, dialect.stdinTextMode);
      const row = fillRow(original, width, args);
      if (args.lengthMismatch && row.length !== width) {
        errorCount = await reportError(
          errors,
          args,
          errorHeaders,
          errorLabel,
          original,
          width,
          next.value.line,
          errorCount,
        );
      }
      if (!args.omitErrorRows || row.length === width) {
        outputCount += 1;
        await pushRow(output, args.linenumbers ? [String(outputCount), ...row] : row);
      }
    }
    signal.throwIfAborted();
    output.channel.close();
    errors.channel.close();
    return errorCount;
  } finally {
    await Promise.allSettled([iterator.return?.()]);
  }
};

const isInputCancellation = (error: unknown, signal: AbortSignal): boolean =>
  signal.aborted &&
  (error === signal.reason ||
    (error instanceof Error &&
      'code' in error &&
      error.code === 'ABORT_ERR' &&
      error.cause === signal.reason));

const hasConsumers = (output: StreamSink, errors: StreamSink): boolean =>
  output.lifecycle !== 'abandoned' || errors.lifecycle !== 'abandoned';

const fillRow = (row: string[], width: number, args: CsvcleanArgs): string[] =>
  args.fillShortRows && row.length < width
    ? [...row, ...Array<string>(width - row.length).fill(args.fillvalue ?? '')]
    : row;

const reportError = async (
  errors: StreamSink,
  args: CsvcleanArgs,
  errorHeaders: string[],
  errorLabel: string | undefined,
  original: string[],
  width: number,
  line: number,
  previousCount: number,
): Promise<number> => {
  const count = previousCount + 1;
  if (count === 1)
    await pushRow(errors, args.linenumbers ? ['line_number', ...errorHeaders] : errorHeaders);
  const prefix = errorLabel ? [errorLabel, String(line - 1)] : [String(line - 1)];
  const errorRow = [
    ...prefix,
    `Expected ${width} columns, found ${original.length} columns`,
    ...original,
  ];
  await pushRow(errors, args.linenumbers ? [String(count), ...errorRow] : errorRow);
  return count;
};

const pushRow = (sink: StreamSink, row: string[]): Promise<void> => {
  if (sink.lifecycle === 'abandoned') return Promise.resolve();
  if (sink.lifecycle === 'pending' && sink.pendingRecords >= pendingReplayLimit) {
    abandonSink(sink, 'replay-buffer');
    return Promise.resolve();
  }
  const pushed = sink.channel.push(row);
  if (sink.lifecycle === 'active') return pushed;
  sink.pendingRecords += 1;
  void Promise.allSettled([pushed]);
  return Promise.resolve();
};

const activateSink = (sink: StreamSink): void => {
  if (sink.lifecycle === 'abandoned')
    throw new Error(`simple-csv-clean ${sink.name} replay buffer filled before consumption`);
  sink.lifecycle = 'active';
  sink.pendingRecords = 0;
};

const abandonSink = (sink: StreamSink, reason: NonNullable<StreamSink['abandonment']>): void => {
  sink.lifecycle = 'abandoned';
  sink.abandonment = reason;
  sink.channel.close();
};

async function* streamOutput(
  preparation: Promise<StreamPreparation>,
): AsyncGenerator<string | Uint8Array, void> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stdout) yield result.stdout;
    return;
  }
  const sink = prepared.state.output;
  activateSink(sink);
  try {
    if (prepared.state.args.addBom) yield '\uFEFF';
    yield* stringifyCsvRecordStream(sink.channel);
  } finally {
    abandonSink(sink, 'consumer-stopped');
  }
}

async function* streamErrors(
  preparation: Promise<StreamPreparation>,
): AsyncGenerator<string | Uint8Array, void> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) yield result.stderr;
    return;
  }
  const sink = prepared.state.errors;
  activateSink(sink);
  try {
    yield* stringifyCsvRecordStream(sink.channel);
  } finally {
    abandonSink(sink, 'consumer-stopped');
  }
}

const resolveErrorLabel = (
  args: CsvcleanArgs,
  inputFile: string | undefined,
): string | undefined => {
  if (!args.label) return undefined;
  if (args.label !== '-') return args.label;
  return inputFile && inputFile !== '-' ? inputFile : 'stdin';
};
