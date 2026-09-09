import {
  csvstackLegacy,
  parseCsvstackArgs,
  parseStackSchemaCommonOptions,
} from '@cli/commands/csvstack/command';
import {
  csvstackGroupMismatchResult,
  filenameGroup,
  groupsMismatch,
  inputPaths,
} from '@cli/commands/csvstack/output';
import { csvstackSchemaStream } from '@cli/commands/csvstack/schema';
import { readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { parseInputManifestCommandOptions } from '@cli/input-manifest-options';
import { commonDialect } from '@cli/options';
import { type CliContext, type CliResult, type CliStreamResult } from '@cli/run';
import { parseSchemaCommandOptions } from '@cli/schema-options';
import type { CsvstackArgs } from '@csv-types/csvstack';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { valueAt } from '@services/parsing/csv';
import { parseCsvRecordStream, stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

type CsvstackStreamPreparation =
  | { kind: 'stream'; args: CsvstackArgs; paths: Array<string | undefined>; groupValues: string[] }
  | { kind: 'buffered'; result: Promise<CliResult> };

type CsvstackInputStream = {
  path: string | undefined;
  headers: string[];
  firstDataRow?: string[];
  iterator: AsyncIterator<string[]>;
};

/**
 * Selects schema-aware, native streaming, or buffered csvstack execution.
 *
 * @param {string[]} argv - Raw csvstack arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output, diagnostics, and eventual exit status.
 */
export const csvstackStream = (argv: string[], context: CliContext): CliStreamResult => {
  const schemaOptions = parseSchemaCommandOptions(argv);
  let manifestOptions = parseInputManifestCommandOptions(schemaOptions.argv);
  if (schemaOptions.active || manifestOptions.active) {
    const common = parseStackSchemaCommonOptions(manifestOptions.argv);
    manifestOptions = { ...manifestOptions, argv: common.argv };
    return csvstackSchemaStream(schemaOptions, manifestOptions, common, context);
  }
  return csvstackLegacyStream(argv, context);
};

const csvstackLegacyStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareCsvstackStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: csvstackStreamOutput(preparation, context),
    stderr: csvstackStreamError(preparation),
  };
};

const prepareCsvstackStream = async (
  argv: string[],
  context: CliContext,
): Promise<CsvstackStreamPreparation> => {
  const args = await parseCsvstackArgs(argv);
  const paths = inputPaths(args);
  const groupValues = args.groups?.split(',') ?? [];
  const invalidGroups = groupsMismatch(args, paths, groupValues);
  const unsupported =
    !streamSafeEncoding(resolveInputEncoding(args.encoding, context)) ||
    [2, 4, 5].includes(args.quoting ?? 0) ||
    args.skipInitialSpace;
  if (invalidGroups || unsupported) {
    return {
      kind: 'buffered',
      result: invalidGroups
        ? Promise.resolve(csvstackGroupMismatchResult())
        : csvstackLegacy(argv, context),
    };
  }
  return { kind: 'stream', args, paths, groupValues };
};

async function* csvstackStreamOutput(
  preparation: Promise<CsvstackStreamPreparation>,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stdout) yield result.stdout;
    return;
  }

  const { args, paths, groupValues } = prepared;
  const inputs = await openCsvstackStreams(paths, args, context);
  try {
    const headers = args.noHeaderRow
      ? inputs[0].headers
      : [...new Set(inputs.flatMap((input) => input.headers))];
    const withGroup = args.filenames || args.groups !== undefined;
    const outputHeaders = withGroup ? [args.groupName ?? 'group', ...headers] : headers;
    if (args.addBom) yield '\uFEFF';
    yield* stringifyCsvRecordStream(
      csvstackOutputRows(inputs, args, headers, outputHeaders, withGroup, groupValues),
      quoteSingletonEmptyOption(args, outputHeaders),
    );
  } finally {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
  }
}

const openCsvstackStreams = async (
  paths: readonly (string | undefined)[],
  args: CsvstackArgs,
  context: CliContext,
): Promise<CsvstackInputStream[]> => {
  const inputs: CsvstackInputStream[] = [];
  const iterators: AsyncIterator<string[]>[] = [];
  try {
    for (const path of paths) {
      const records = parseCsvRecordStream(
        readCsvInputStream(path, context, args.encoding),
        commonDialect({ ...args, stdinTextMode: !path || path === '-' }),
      );
      const iterator = records[Symbol.asyncIterator]();
      iterators.push(iterator);
      const first = await iterator.next();
      inputs.push({
        path,
        headers: args.noHeaderRow
          ? makeDefaultHeaders(first.done ? 0 : first.value.length)
          : first.done
            ? []
            : first.value,
        firstDataRow: args.noHeaderRow && !first.done ? first.value : undefined,
        iterator,
      });
    }
  } catch (error) {
    await Promise.allSettled(iterators.map(async (iterator) => iterator.return?.()));
    throw error;
  }
  return inputs;
};

async function* csvstackOutputRows(
  inputs: readonly CsvstackInputStream[],
  args: CsvstackArgs,
  headers: readonly string[],
  outputHeaders: string[],
  withGroup: boolean,
  groupValues: readonly string[],
): AsyncIterable<string[]> {
  let lineNumber = 0;
  yield args.linenumbers ? ['line_number', ...outputHeaders] : outputHeaders;
  for (const [inputIndex, input] of inputs.entries()) {
    for await (const row of inputRows(input)) {
      if (!args.noHeaderRow && row.length > input.headers.length) {
        throw new Error('ValueError: dict contains fields not in fieldnames: None');
      }
      const cells = args.noHeaderRow
        ? row
        : headers.map((header) => valueAt(row, input.headers.lastIndexOf(header)));
      const grouped = withGroup
        ? [args.filenames ? filenameGroup(input.path) : groupValues[inputIndex], ...cells]
        : cells;
      lineNumber += 1;
      yield args.linenumbers ? [String(lineNumber), ...grouped] : grouped;
    }
  }
}

const quoteSingletonEmptyOption = (args: CsvstackArgs, headers: readonly string[]) =>
  !args.linenumbers && headers.length === 1 && headers[0] === '' ? { quoted_empty: true } : {};

async function* inputRows(input: CsvstackInputStream): AsyncIterable<string[]> {
  if (input.firstDataRow) yield input.firstDataRow;
  for (;;) {
    const next = await input.iterator.next();
    if (next.done) break;
    yield next.value;
  }
}

async function* csvstackStreamError(
  preparation: Promise<CsvstackStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) yield result.stderr;
  }
}
