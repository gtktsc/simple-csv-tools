import { readCsvInputStream } from '@cli/input';
import { commonDialect } from '@cli/options';
import { type CliContext } from '@cli/run';
import type { CsvstackArgs, SchemaStackInput } from '@csv-types/csvstack';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { valueAt } from '@services/parsing/csv';
import { type CsvStreamRecord, parseCsvRecordInfoStream } from '@services/parsing/csv-stream';

/**
 * Opens schema-stack sources and consumes only enough data to establish headers.
 *
 * @param {Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>} sources - Inputs and manifest metadata.
 * @param {CsvstackArgs} args - CSV dialect and header options.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {Promise<SchemaStackInput[]>} Open iterators with resolved source headers.
 */
export const openSchemaStackInputs = async (
  sources: Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>,
  args: CsvstackArgs,
  context: CliContext,
): Promise<SchemaStackInput[]> => {
  const inputs: SchemaStackInput[] = [];
  try {
    for (const { path, metadata } of sources) {
      const records = parseCsvRecordInfoStream(
        readCsvInputStream(path, context, args.encoding),
        commonDialect({ ...args, stdinTextMode: !path || path === '-' }),
      );
      const iterator = records[Symbol.asyncIterator]();
      const first = await iterator.next();
      inputs.push({
        path,
        metadata,
        headers: args.noHeaderRow
          ? makeDefaultHeaders(first.done ? 0 : first.value.record.length)
          : first.done
            ? []
            : first.value.record,
        firstData: args.noHeaderRow && !first.done ? first.value : undefined,
        iterator,
      });
    }
  } catch (error) {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
    throw error;
  }
  return inputs;
};

/**
 * Materializes every schema-stack source for table-wide inference.
 *
 * @param {Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>} sources - Inputs and manifest metadata.
 * @param {CsvstackArgs} args - CSV dialect and header options.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {Promise<Array<{ path: string | undefined; metadata: Readonly<Record<string, string>>; headers: string[]; rows: CsvStreamRecord[] }>>} Loaded inputs in source order.
 */
export const loadSchemaStackInputs = async (
  sources: Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>,
  args: CsvstackArgs,
  context: CliContext,
): Promise<
  Array<{
    path: string | undefined;
    metadata: Readonly<Record<string, string>>;
    headers: string[];
    rows: CsvStreamRecord[];
  }>
> => {
  const inputs = await openSchemaStackInputs(sources, args, context);
  try {
    const loaded = [];
    for (const input of inputs) {
      const rows: CsvStreamRecord[] = [];
      for await (const item of schemaInputRows(input)) rows.push(item);
      loaded.push({ path: input.path, metadata: input.metadata, headers: input.headers, rows });
    }
    return loaded;
  } finally {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
  }
};

/**
 * Replays a buffered first row before continuing an input iterator.
 *
 * @param {SchemaStackInput} input - Open source and optional buffered row.
 * @returns {AsyncIterable<CsvStreamRecord>} Every data record exactly once.
 */
export async function* schemaInputRows(input: SchemaStackInput): AsyncIterable<CsvStreamRecord> {
  try {
    if (input.firstData) yield input.firstData;
    for (;;) {
      const next = await input.iterator.next();
      if (next.done) return;
      yield next.value;
    }
  } finally {
    await input.iterator.return?.().catch(() => undefined);
  }
}

/**
 * Aligns a physical row and manifest metadata to the resolved logical schema.
 *
 * Metadata values take precedence over CSV fields with the same name.
 *
 * @param {readonly string[]} sourceHeaders - Physical source headers.
 * @param {readonly string[]} row - Physical source values.
 * @param {readonly string[]} logicalHeaders - Desired output field order.
 * @param {Readonly<Record<string, string>>} metadata - Manifest fields attached to the source.
 * @returns {Record<string, string>} Logical record ready for schema validation.
 */
export const logicalRecord = (
  sourceHeaders: readonly string[],
  row: readonly string[],
  logicalHeaders: readonly string[],
  metadata: Readonly<Record<string, string>>,
): Record<string, string> =>
  Object.fromEntries(
    logicalHeaders.map((header) => [
      header,
      header in metadata
        ? (metadata[header] ?? '')
        : valueAt(row, sourceHeaders.lastIndexOf(header)),
    ]),
  );
