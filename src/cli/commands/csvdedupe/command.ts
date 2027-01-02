import { positionalFile } from '@cli/commands/helpers';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { commonDialect } from '@cli/options';
import {
  type CliContext,
  type CliResult,
  type CliStreamResult,
  collectCliStreamResult,
} from '@cli/run';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { resolveColumnIds } from '@services/columns';
import { parseCsv, valueAt } from '@services/parsing/csv';
import { parseCsvRecordStream, stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

import { parseCsvdedupeArgs } from './arguments.js';

type CsvdedupeArgs = Awaited<ReturnType<typeof parseCsvdedupeArgs>>;

/**
 * Removes repeated rows from CSV input and returns the complete output.
 *
 * @param {string[]} argv - Raw csvdedupe arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Remaining rows and exit status.
 */
export const csvdedupe = (argv: string[], context: CliContext): Promise<CliResult> =>
  collectCliStreamResult(csvdedupeStream(argv, context));

/**
 * Removes repeated rows while it reads the input.
 *
 * Memory use grows with the number of different keys. `--keep last` also holds
 * the remaining rows until the input ends.
 *
 * @param {string[]} argv - Raw csvdedupe arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output channels and completion status.
 */
export const csvdedupeStream = (argv: string[], context: CliContext): CliStreamResult => ({
  exitCode: 0,
  stdout: dedupedOutput(argv, context),

  stderr: (async function* () {})(),
});

async function* dedupedOutput(
  argv: string[],
  context: CliContext,
): AsyncGenerator<string | Uint8Array, void> {
  const args = await parseCsvdedupeArgs(argv);
  const records = inputRecords(args, context)[Symbol.asyncIterator]();
  try {
    const first = await records.next();
    if (first.done) return;
    const headers = args.noHeaderRow ? makeDefaultHeaders(first.value.length) : first.value;
    const keyColumns = resolveColumnIds([...headers], args.columns, {
      zero: args.zero,
      defaultHeaders: args.noHeaderRow,
    });
    const rows = dataRows(records, args.noHeaderRow ? first.value : undefined);
    const key = (row: readonly string[]): string =>
      JSON.stringify(
        args.columns ? keyColumns.map((index) => valueAt(row, index)) : padded(row, headers.length),
      );
    if (args.addBom) yield '\uFEFF';
    yield* stringifyCsvRecordStream(
      withHeader(headers, args.keep === 'last' ? lastRows(rows, key) : firstRows(rows, key)),
    );
  } finally {
    await records.return?.();
  }
}

async function* inputRecords(args: CsvdedupeArgs, context: CliContext): AsyncIterable<string[]> {
  const file = positionalFile(args);
  const dialect = commonDialect({ ...args, stdinTextMode: !file || file === '-' });
  const streamable =
    streamSafeEncoding(resolveInputEncoding(args.encoding, context)) &&
    ![2, 4, 5].includes(args.quoting ?? 0) &&
    !dialect.skipInitialSpace;
  if (streamable) {
    yield* parseCsvRecordStream(readCsvInputStream(file, context, args.encoding), dialect);
    return;
  }
  const table = parseCsv(await readCommandInput(file, context, args.encoding), dialect);
  if (!table.defaultHeaders && table.headers.length > 0) yield table.headers;
  yield* table.rows;
}

async function* dataRows(
  records: AsyncIterator<string[]>,
  first: string[] | undefined,
): AsyncIterable<string[]> {
  if (first) yield first;
  for (let next = await records.next(); !next.done; next = await records.next()) yield next.value;
}

async function* withHeader(
  headers: string[],
  rows: AsyncIterable<string[]>,
): AsyncIterable<string[]> {
  yield headers;
  yield* rows;
}

async function* firstRows(
  rows: AsyncIterable<string[]>,
  key: (row: readonly string[]) => string,
): AsyncIterable<string[]> {
  const seen = new Set<string>();
  for await (const row of rows) {
    const rowKey = key(row);
    if (seen.has(rowKey)) continue;
    seen.add(rowKey);
    yield row;
  }
}

async function* lastRows(
  rows: AsyncIterable<string[]>,
  key: (row: readonly string[]) => string,
): AsyncIterable<string[]> {
  const kept = new Map<string, string[]>();
  for await (const row of rows) {
    const rowKey = key(row);
    // A map keeps the first position of a key, so the key is added again at the end.
    kept.delete(rowKey);
    kept.set(rowKey, row);
  }
  yield* kept.values();
}

const padded = (row: readonly string[], width: number): string[] =>
  Array.from({ length: Math.max(row.length, width) }, (_, index) => valueAt(row, index));
