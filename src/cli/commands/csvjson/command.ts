import { geoJsonResult } from '@cli/commands/csvjson/geojson';
import { rawCsvjsonResult, rawRowToObject } from '@cli/commands/csvjson/raw';
import { jsonStringify } from '@cli/commands/csvjson/serialization';
import {
  inferColumnTypes,
  jsonResult,
  orderedJsonObject,
  rowToObject,
  valueKeyString,
  withCsvjsonBom,
} from '@cli/commands/csvjson/standard';
import { canStreamCsvjson, validateCsvjsonArgs } from '@cli/commands/csvjson/validation';
import {
  normalizeTypedHeaders,
  parseCommandArgs,
  positionalFile,
  validateTypedRows,
} from '@cli/commands/helpers';
import { CliError, formatCliError } from '@cli/errors';
import { readCommandInput, readCsvInputStream, resolveInputEncoding } from '@cli/input';
import { addCommonOptions, commonDialect } from '@cli/options';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import { requireTextColumns, resolveTextColumns } from '@cli/text-columns';
import type { ColumnType, CsvjsonArgs, JsonObject } from '@csv-types/csvjson';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { validateTypedLocale } from '@services/inference/typed';
import { csvSniffWarning, parseCsv } from '@services/parsing/csv';
import { parseCsvRecordStream } from '@services/parsing/csv-stream';
import { streamSafeEncoding } from '@services/streaming';

/**
 * Converts complete CSV input into JSON or GeoJSON with optional type inference.
 *
 * @param {string[]} argv - Raw csvjson arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Serialized output, warnings, and exit status.
 */
export const csvjson = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCsvjsonArgs(argv);

  const validationError = validateCsvjsonArgs(args);
  if (validationError) {
    return validationError;
  }
  if (!args.noInference) {
    validateTypedLocale(args.locale);
  }

  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  const inputOptions = csvjsonInputOptions(args, inputFile);
  const dialect = commonDialect(inputOptions);
  if (canStreamCsvjson(args)) {
    return rawCsvjsonResult(input, dialect, args, argv, context);
  }
  const stderr = csvSniffWarning(input, inputOptions);
  const table = parseCsv(input, dialect);
  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const headers = normalized.headers;
  const tableStderr = `${stderr}${normalized.stderr}`;

  try {
    validateTypedRows(headers, table.rows);
    requireTextColumns(args, [headers]);
    const textColumns = resolveTextColumns(args, headers);
    const columnTypes = inferColumnTypes(headers, table.rows, args, textColumns);
    const objects = table.rows.map((row) =>
      rowToObject(headers, row, args, columnTypes, textColumns),
    );
    return renderCsvjson(objects, args, table.headers, headers, columnTypes, tableStderr);
  } catch (error) {
    return {
      exitCode: error instanceof CliError ? error.exitCode : 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: `${tableStderr}${formatCliError(error, { argv, command: 'simple-csv-json', cwd: context.cwd })}`,
    };
  }
};

const csvjsonInputOptions = (args: CsvjsonArgs, inputFile: string | undefined): CsvjsonArgs => {
  const stdin = inputFile === undefined || inputFile === '-';
  return { ...args, stdinTextMode: stdin };
};

const renderCsvjson = (
  objects: JsonObject[],
  args: CsvjsonArgs,
  sourceHeaders: readonly string[],
  headers: readonly string[],
  columnTypes: readonly ColumnType[],
  stderr: string,
): CliResult => {
  if (args.lat && args.lon) return geoJsonResult(objects, args, headers, stderr);
  if (args.stream) return csvjsonStreamResult(objects, args, stderr);
  if (args.key) return keyedCsvjsonResult(objects, args.key, sourceHeaders, args, stderr);
  return jsonResult(objects, args, stderr);
};

const csvjsonStreamResult = (
  objects: readonly JsonObject[],
  args: CsvjsonArgs,
  stderr: string,
): CliResult => ({
  exitCode: 0,
  stdout: withCsvjsonBom(
    objects
      .map((object) => jsonStringify(object))
      .join('\n')
      .concat(objects.length > 0 ? '\n' : ''),
    args,
  ),
  stderr,
});

const keyedCsvjsonResult = (
  objects: readonly JsonObject[],
  keyColumn: string,
  headers: readonly string[],
  args: CsvjsonArgs,
  stderr: string,
): CliResult => {
  if (!headers.includes(keyColumn)) throw new CliError(`KeyError: '${keyColumn}'`, 1);
  const keyed = new Set<string>();
  const keyedEntries: Array<[string, JsonObject]> = [];
  for (const object of objects) {
    const key = valueKeyString(object[keyColumn]);
    if (keyed.has(key)) {
      throw new CliError(`ValueError: Value ${key} is not unique in the key column.`, 1);
    }
    keyed.add(key);
    keyedEntries.push([key, object]);
  }
  return jsonResult(orderedJsonObject(keyedEntries), args, stderr);
};

const parseCsvjsonArgs = (argv: string[]): Promise<CsvjsonArgs> => {
  return parseCommandArgs<CsvjsonArgs>('simple-csv-json', argv, (parser) =>
    addCommonOptions(parser)
      .usage('Usage: $0 [options] [FILE]')
      .option('indent', {
        alias: 'i',
        type: 'number',
      })
      .option('key', {
        alias: 'k',
        type: 'string',
      })
      .option('stream', {
        type: 'boolean',
        default: false,
      })
      .option('lat', {
        type: 'string',
      })
      .option('lon', {
        type: 'string',
      })
      .option('type', {
        type: 'string',
      })
      .option('geometry', {
        type: 'string',
      })
      .option('crs', {
        type: 'string',
      })
      .option('bbox', {
        type: 'boolean',
        default: true,
      })
      .option('no-bbox', {
        type: 'boolean',
        default: false,
      })
      .option('snifflimit', {
        alias: 'y',
        type: 'number',
        default: 1024,
      })
      .option('no-inference', {
        alias: 'I',
        type: 'boolean',
        default: false,
      }),
  );
};

type CsvjsonStreamPreparation =
  | { kind: 'stream'; args: CsvjsonArgs; inputFile: string | undefined }
  | { kind: 'buffered'; result: Promise<CliResult> };

/**
 * Streams newline-delimited JSON when the requested dialect is incrementally safe.
 *
 * Unsupported option combinations transparently use the buffered command path.
 *
 * @param {string[]} argv - Raw csvjson arguments.
 * @param {CliContext} context - Working directory and injectable input streams.
 * @returns {CliStreamResult} Lazy output, diagnostics, and eventual exit status.
 */
export const csvjsonStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareCsvjsonStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: csvjsonStreamOutput(preparation, context),
    stderr: csvjsonStreamError(preparation),
  };
};

const prepareCsvjsonStream = async (
  argv: string[],
  context: CliContext,
): Promise<CsvjsonStreamPreparation> => {
  const args = await parseCsvjsonArgs(argv);
  const validation = validateCsvjsonArgs(args);
  const nativeStreamable =
    canStreamCsvjson(args) &&
    !args.lat &&
    !args.lon &&
    !args.key &&
    streamSafeEncoding(resolveInputEncoding(args.encoding, context)) &&
    ![2, 4, 5].includes(args.quoting ?? 0) &&
    !args.skipInitialSpace &&
    !args.skipinitialspace;
  if (validation || !nativeStreamable) {
    return {
      kind: 'buffered',
      result: validation ? Promise.resolve(validation) : csvjson(argv, context),
    };
  }
  return { kind: 'stream', args, inputFile: positionalFile(args) };
};

async function* csvjsonStreamOutput(
  preparation: Promise<CsvjsonStreamPreparation>,
  context: CliContext,
): AsyncIterable<string | Uint8Array> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stdout) yield result.stdout;
    return;
  }
  const { args, inputFile } = prepared;
  if (args.addBom) yield '\uFEFF';
  const records = parseCsvRecordStream(
    readCsvInputStream(inputFile, context, args.encoding),
    commonDialect({ ...args, noHeaderRow: false, stdinTextMode: !inputFile || inputFile === '-' }),
  );
  const iterator = records[Symbol.asyncIterator]();
  try {
    const first = await iterator.next();
    if (first.done) return;
    const headers = args.noHeaderRow ? makeDefaultHeaders(first.value.length) : first.value;
    requireTextColumns(args, [headers]);
    if (args.noHeaderRow) {
      yield `${jsonStringify(rawRowToObject(headers, first.value))}\n`;
    }
    for (;;) {
      const next = await iterator.next();
      if (next.done) break;
      yield `${jsonStringify(rawRowToObject(headers, next.value))}\n`;
    }
  } finally {
    await iterator.return?.().catch(() => undefined);
  }
}

async function* csvjsonStreamError(
  preparation: Promise<CsvjsonStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stderr) yield result.stderr;
  }
}

export { canStreamCsvjson } from './validation.js';
export { rawJsonValues, orderedJsonObjects } from './values.js';
