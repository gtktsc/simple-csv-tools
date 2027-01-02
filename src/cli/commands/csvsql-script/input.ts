import { type FileHandle, open } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import {
  defaultHeaders,
  logicalWorkflowRecord,
  workflowInputRows,
} from '@cli/commands/csvsql-script/helpers';
import { readCsvInputStream } from '@cli/input';
import { commonDialect, commonInferenceOptions } from '@cli/options';
import type { CliContext } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import { resolveTextColumns } from '@cli/text-columns';
import type {
  ImportConfiguration,
  OpenWorkflowInput,
  WorkflowSource,
} from '@csv-types/csvsql-script';
import { isNullLike } from '@helpers/nulls';
import {
  isBooleanToken,
  isDateTimeToken,
  isDateToken,
  isNumberToken,
  isTimeDeltaToken,
  type TypedOptions,
} from '@services/inference/typed';
import { int64Text } from '@services/inference/whole-numbers';
import { parseCsvRecordInfoStream } from '@services/parsing/csv-stream';
import { type InputSchemaType, resolveInputSchema } from '@services/schema/input-schema';

/**
 * Resolves positional paths or securely materializes standard input for repeatable reads.
 *
 * @param {CsvsqlArgs} args - Positional inputs and encoding options.
 * @param {CliContext} context - Working directory and injectable stdin sources.
 * @param {string} temporaryDirectory - Private directory for materialized stdin.
 * @returns {Promise<WorkflowSource[]>} Reopenable sources with provenance labels.
 */
export const positionalWorkflowSources = async (
  args: CsvsqlArgs,
  context: CliContext,
  temporaryDirectory: string,
): Promise<WorkflowSource[]> => {
  const paths = args._.length > 0 ? args._.map(String) : ['-'];
  const sources: WorkflowSource[] = [];
  let stdin: WorkflowSource | undefined;
  for (const path of paths) {
    if (path === '-') {
      stdin ??= await materializeWorkflowStdin(context, temporaryDirectory);
      sources.push(stdin);
    } else {
      sources.push({ path: resolve(context.cwd, path), source: path, metadata: {} });
    }
  }
  return sources;
};

const materializeWorkflowStdin = async (
  context: CliContext,
  temporaryDirectory: string,
): Promise<WorkflowSource> => {
  const path = join(temporaryDirectory, 'stdin.csv');
  const handle = await open(path, 'wx', 0o600);
  try {
    const encoding = await writeWorkflowStdin(handle, context);
    await handle.sync();
    return { path, source: '<stdin>', metadata: {}, encoding };
  } finally {
    await handle.close();
  }
};

const writeWorkflowStdin = async (
  handle: FileHandle,
  context: CliContext,
): Promise<string | undefined> => {
  if (context.stdinBuffer !== undefined) {
    await handle.writeFile(context.stdinBuffer);
  } else if (context.stdin !== undefined) {
    await handle.writeFile(context.stdin);
    return 'utf-8';
  } else if (context.readStdinStream) {
    for await (const chunk of context.readStdinStream()) await handle.writeFile(chunk);
  } else {
    const buffer = await context.readStdinBuffer?.();
    if (buffer !== undefined) {
      await handle.writeFile(buffer);
    } else {
      await handle.writeFile((await context.readStdin?.()) ?? '');
      return 'utf-8';
    }
  }
  return undefined;
};

/**
 * Opens workflow CSV streams and consumes only enough data to establish headers.
 *
 * @param {readonly WorkflowSource[]} sources - Reopenable source descriptors.
 * @param {CsvsqlArgs} args - CSV dialect and header options.
 * @param {CliContext} context - Working directory and input policy.
 * @returns {Promise<OpenWorkflowInput[]>} Open iterators with resolved headers.
 */
export const openWorkflowInputs = async (
  sources: readonly WorkflowSource[],
  args: CsvsqlArgs,
  context: CliContext,
): Promise<OpenWorkflowInput[]> => {
  const opened: OpenWorkflowInput[] = [];
  try {
    for (const source of sources) {
      const records = parseCsvRecordInfoStream(
        readCsvInputStream(source.path, context, source.encoding ?? args.encoding),
        commonDialect({ ...args, stdinTextMode: false }),
      );
      const iterator = records[Symbol.asyncIterator]();
      const first = await iterator.next();
      opened.push({
        ...source,
        headers: args.noHeaderRow
          ? defaultHeaders(first.done ? 0 : first.value.record.length)
          : first.done
            ? []
            : first.value.record,
        firstData: args.noHeaderRow && !first.done ? first.value : undefined,
        iterator,
      });
    }
  } catch (error) {
    await Promise.allSettled(opened.map(async ({ iterator }) => iterator.return?.()));
    throw error;
  }
  return opened;
};

/**
 * Verifies every source header set against the configured strict schema contract.
 *
 * @param {readonly OpenWorkflowInput[]} inputs - Open sources and physical headers.
 * @param {ImportConfiguration} configuration - Schema and metadata columns.
 * @param {SchemaCommandOptions} schemaOptions - Strictness policy.
 * @returns {void}
 */
export const validateSourceSchemas = (
  inputs: readonly OpenWorkflowInput[],
  configuration: ImportConfiguration,
  schemaOptions: SchemaCommandOptions,
): void => {
  for (const input of inputs) {
    resolveInputSchema({
      schema: configuration.schema,
      metadataHeaders: configuration.metadataHeaders,
      sourceHeaders: input.headers,
      strict: schemaOptions.strictSchema,
    });
  }
};

type InferenceFlags = {
  filled: boolean;
  text: boolean;
  boolean: boolean;
  number: boolean;
  integer: boolean;
  timedelta: boolean;
  date: boolean;
  datetime: boolean;
};

/**
 * Infers one shared schema type for each metadata or source column.
 * Scans values incrementally without retaining entire tables.
 *
 * @param {readonly OpenWorkflowInput[]} inputs - Open source iterators.
 * @param {readonly string[]} metadataHeaders - Manifest-provided logical columns.
 * @param {readonly string[]} sourceHeaders - Unified physical source columns.
 * @param {CsvsqlArgs} args - Locale, date, and null inference options.
 * @returns {Promise<ReadonlyMap<string, InputSchemaType>>} Inferred type by logical header.
 */
export const inferWorkflowTypes = async (
  inputs: readonly OpenWorkflowInput[],
  metadataHeaders: readonly string[],
  sourceHeaders: readonly string[],
  args: CsvsqlArgs,
): Promise<ReadonlyMap<string, InputSchemaType>> => {
  const headers = [...metadataHeaders, ...sourceHeaders];
  const textColumns = resolveTextColumns(args, headers);
  const flags = headers.map<InferenceFlags>((_, index) => ({
    filled: false,
    text: textColumns.has(index),
    boolean: true,
    number: true,
    integer: Boolean(args.integers),
    timedelta: true,
    date: true,
    datetime: true,
  }));
  const options = commonInferenceOptions(args);
  for (const input of inputs) {
    for await (const item of workflowInputRows(input)) {
      const record = logicalWorkflowRecord(input, item.record, metadataHeaders, sourceHeaders);
      headers.forEach((header, index) => {
        updateInference(flags[index], record[header] ?? '', options);
      });
    }
  }
  return new Map(headers.map((header, index) => [header, inferredType(flags[index], options)]));
};

const updateInference = (flags: InferenceFlags, value: string, options: TypedOptions): void => {
  if (flags.text) return;
  const nullable = isNullLike(value, options);
  flags.filled ||= !nullable;
  flags.boolean &&= isBooleanToken(value, options);
  flags.number &&= nullable || isNumberToken(value, options);
  flags.integer &&= nullable || int64Text(value, options) !== undefined;
  flags.timedelta &&= nullable || isTimeDeltaToken(value);
  flags.date &&= nullable || isDateToken(value, options);
  flags.datetime &&= nullable || isDateTimeToken(value, options);
};

const inferredType = (flags: InferenceFlags, options: TypedOptions): InputSchemaType => {
  if (flags.text) return 'text';
  if (flags.boolean && !(flags.integer && flags.filled)) return 'boolean';
  if (options.dateFormat && flags.date) return 'date';
  if (options.datetimeFormat && flags.datetime) return 'datetime';
  if (flags.number) return flags.integer ? 'integer' : 'number';
  if (flags.timedelta) return 'text';
  if (flags.date) return 'date';
  if (flags.datetime) return 'datetime';
  return 'text';
};
