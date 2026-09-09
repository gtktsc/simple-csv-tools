import { parseCsvstackArgs } from '@cli/commands/csvstack/arguments';
import {
  csvstackGroupMismatchError,
  filenameGroup,
  groupsMismatch,
  inputPaths,
  stackOutput,
} from '@cli/commands/csvstack/output';
import {
  loadSchemaStackInputs,
  logicalRecord,
  openSchemaStackInputs,
  schemaInputRows,
} from '@cli/commands/csvstack/schema-input';
import {
  deferred,
  hasGroupNameOption,
  inferredSchemaType,
  invalidExitCode,
  invalidRecordMessage,
  prepareRejectWriter,
  requiredStackManifestValue,
  rowShapeIssues,
  schemaStackErrors,
} from '@cli/commands/csvstack/validation';
import { asErrorMessage, CliError } from '@cli/errors';
import { type InputManifestCommandOptions } from '@cli/input-manifest-options';
import { commonInferenceOptions } from '@cli/options';
import { type AtomicOutputWriter, publishAtomicOutput } from '@cli/output';
import { withPrestartCancellation } from '@cli/prestart-cancellation';
import { type CliContext, type CliStreamResult } from '@cli/run';
import { type SchemaCommandOptions } from '@cli/schema-options';
import type {
  CsvstackArgs,
  RecordCounters,
  SchemaStackCompletion,
  SchemaStackInput,
  StackSchemaCommonOptions,
} from '@csv-types/csvstack';
import { inferTypedColumnTypes } from '@services/inference/typed';
import { readInputManifest } from '@services/input-manifest';
import { valueAt } from '@services/parsing/csv';
import { stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import {
  loadInputSchema,
  resolveInputSchema,
  validateSchemaRecord,
} from '@services/schema/input-schema';

/**
 * Streams schema-aware stacking with atomic reject publication and record counters.
 *
 * @param {SchemaCommandOptions} options - Schema validation and invalid-record policy.
 * @param {InputManifestCommandOptions} manifestOptions - Input manifest selection options.
 * @param {StackSchemaCommonOptions} common - Parsed inference values and remaining arguments.
 * @param {CliContext} context - Working directory, inputs, and output policy.
 * @returns {CliStreamResult} Lazy CSV, diagnostics, and eventual exit status.
 */
export const csvstackSchemaStream = (
  options: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  common: StackSchemaCommonOptions,
  context: CliContext,
): CliStreamResult => {
  const completion = deferred<SchemaStackCompletion>();
  return {
    exitCode: completion.promise.then(({ exitCode }) => exitCode),
    stdout: withPrestartCancellation(
      csvstackSchemaOutput(options, manifestOptions, common, context, completion.resolve),
      (error) => {
        completion.resolve({
          exitCode: error instanceof CliError ? error.exitCode : 1,
          counters: { read: 0, accepted: 0, rejected: 0 },
          error: asErrorMessage(error),
        });
      },
    ),
    stderr: schemaStackErrors(completion.promise),
  };
};

async function* csvstackSchemaOutput(
  options: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  common: StackSchemaCommonOptions,
  context: CliContext,
  complete: (value: SchemaStackCompletion) => void,
): AsyncGenerator<string | Uint8Array, void> {
  const counters: RecordCounters = { read: 0, accepted: 0, rejected: 0 };
  let rejectWriter: AtomicOutputWriter | undefined;
  let inputs: SchemaStackInput[] = [];
  try {
    const prepared = await prepareCsvstackSchema(manifestOptions, common, context);
    const { args, sources, metadataHeaders } = prepared;
    if (options.inferSchema) {
      const result = await csvstackInferredSchemaOutput(
        options,
        args,
        sources,
        metadataHeaders,
        context,
        counters,
      );
      if (result.stdout) yield result.stdout;
      complete({ exitCode: result.exitCode, counters, error: result.error });
      return;
    }

    rejectWriter = await prepareRejectWriter(options, context);
    const preparedStack = await prepareValidatedSchemaStack(
      options,
      args,
      sources,
      metadataHeaders,
      context,
    );
    inputs = preparedStack.inputs;
    const { resolved } = preparedStack;
    if (args.addBom) yield '\uFEFF';
    let lineNumber = 0;
    let fatalError: string | undefined;

    async function* outputRows(): AsyncIterable<string[]> {
      yield args.linenumbers ? ['line_number', ...resolved.headers] : [...resolved.headers];
      sourceLoop: for (const input of inputs) {
        for await (const item of schemaInputRows(input)) {
          counters.read += 1;
          const raw = logicalRecord(input.headers, item.record, resolved.headers, input.metadata);
          const issues = rowShapeIssues(item.record, input.headers);
          const validated = validateSchemaRecord(raw, resolved, commonInferenceOptions(args));
          issues.push(...validated.issues);
          if (issues.length > 0) {
            counters.rejected += 1;
            if (options.onInvalid === 'collect') {
              if (!rejectWriter) throw new Error('collect mode requires a rejects writer');
              await rejectWriter.write(
                `${JSON.stringify({
                  source: input.path ?? '<stdin>',
                  line: item.line,
                  values: raw,
                  metadata: input.metadata,
                  issues,
                })}\n`,
              );
            }
            if (options.onInvalid === 'fail') {
              fatalError = invalidRecordMessage(input.path, item.line, issues);
              break sourceLoop;
            }
            continue;
          }
          counters.accepted += 1;
          lineNumber += 1;
          yield args.linenumbers ? [String(lineNumber), ...validated.values] : validated.values;
        }
      }
    }

    yield* stringifyCsvRecordStream(outputRows());
    if (fatalError) {
      await rejectWriter?.discard();
      complete({ exitCode: 1, counters, error: fatalError });
      return;
    }
    if (rejectWriter) {
      await publishAtomicOutput(await rejectWriter.finish());
    }
    complete({ exitCode: invalidExitCode(options, counters), counters });
  } catch (error) {
    try {
      await rejectWriter?.discard();
    } catch {
      // Ignore reject-file cleanup errors so they do not mask the stack-processing error.
    }
    complete({
      exitCode: error instanceof CliError ? error.exitCode : 1,
      counters,
      error: asErrorMessage(error),
    });
  } finally {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
    await rejectWriter?.discard().catch(() => undefined);
    complete({ exitCode: 1, counters, error: 'CSV output cancelled' });
  }
}

const prepareCsvstackSchema = async (
  manifestOptions: InputManifestCommandOptions,
  common: StackSchemaCommonOptions,
  context: CliContext,
) => {
  const parsedArgs = await parseCsvstackArgs(manifestOptions.argv);
  const combinedNullValues = [...(parsedArgs.nullValue ?? []), ...(common.nullValue ?? [])];
  const args: CsvstackArgs = {
    ...parsedArgs,
    locale: common.locale ?? parsedArgs.locale,
    blanks: common.blanks || parsedArgs.blanks,
    nullValue: combinedNullValues.length > 0 ? combinedNullValues : undefined,
  };
  const paths = inputPaths(args);
  const groupValues = args.groups?.split(',') ?? [];
  if (groupsMismatch(args, paths, groupValues)) throw new CliError(csvstackGroupMismatchError());
  if (manifestExcludesStackArgs(manifestOptions, args))
    throw new CliError('--inputs excludes positional files, -g, --filenames, and --group-name');
  const manifest = manifestOptions.active
    ? await readInputManifest({
        path: requiredStackManifestValue(manifestOptions.inputs, '--inputs'),
        pathColumn: requiredStackManifestValue(manifestOptions.pathColumn, '--path-column'),
        metadata: manifestOptions.metadata,
        cwd: context.cwd,
      })
    : undefined;
  const metadataHeaders = manifest ? [...manifest.metadataHeaders] : stackMetadataHeaders(args);
  const sources = manifest
    ? manifest.sources.map(({ path, metadata }) => ({ path, metadata }))
    : paths.map((path, index) => ({
        path,
        metadata: stackSourceMetadata(args, metadataHeaders, groupValues, path, index),
      }));
  return { args, sources, metadataHeaders };
};

const manifestExcludesStackArgs = (
  options: InputManifestCommandOptions,
  args: CsvstackArgs,
): boolean =>
  options.active &&
  (args._.length > 0 ||
    args.groups !== undefined ||
    Boolean(args.filenames) ||
    hasGroupNameOption(options.argv));

const stackMetadataHeaders = (args: CsvstackArgs): string[] =>
  args.filenames || args.groups !== undefined ? [args.groupName ?? 'group'] : [];

const stackSourceMetadata = (
  args: CsvstackArgs,
  headers: readonly string[],
  groups: readonly string[],
  path: string | undefined,
  index: number,
): Record<string, string> =>
  headers.length === 0
    ? {}
    : {
        [headers[0]]: args.filenames ? filenameGroup(path) : groups[index],
      };

const prepareValidatedSchemaStack = async (
  options: SchemaCommandOptions,
  args: CsvstackArgs,
  sources: Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>,
  metadataHeaders: readonly string[],
  context: CliContext,
) => {
  const schema = options.schema ? await loadInputSchema(options.schema, context.cwd) : undefined;
  const inputs = await openSchemaStackInputs(sources, args, context);
  try {
    const sourceHeaders = [...new Set(inputs.flatMap(({ headers }) => headers))];
    for (const input of inputs)
      resolveInputSchema({
        schema,
        metadataHeaders,
        sourceHeaders: input.headers,
        strict: options.strictSchema,
      });
    const resolved = resolveInputSchema({
      schema,
      metadataHeaders,
      sourceHeaders,
      strict: options.strictSchema,
    });
    return { inputs, resolved };
  } catch (error) {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
    throw error;
  }
};

const csvstackInferredSchemaOutput = async (
  options: SchemaCommandOptions,
  args: CsvstackArgs,
  sources: Array<{ path: string | undefined; metadata: Readonly<Record<string, string>> }>,
  metadataHeaders: readonly string[],
  context: CliContext,
  counters: RecordCounters,
): Promise<{ stdout: string; exitCode: number; error?: string }> => {
  const schema = options.schema ? await loadInputSchema(options.schema, context.cwd) : undefined;
  const loaded = await loadSchemaStackInputs(sources, args, context);
  const sourceHeaders = [...new Set(loaded.flatMap(({ headers }) => headers))];
  for (const input of loaded) {
    resolveInputSchema({ schema, metadataHeaders, sourceHeaders: input.headers });
  }
  const alignedRows = loaded.flatMap((input) =>
    input.rows.map(({ record }) => [
      ...metadataHeaders.map((header) => input.metadata[header]),
      ...sourceHeaders.map((header) => valueAt(record, input.headers.lastIndexOf(header))),
    ]),
  );
  const inferred = inferTypedColumnTypes(
    alignedRows,
    metadataHeaders.length + sourceHeaders.length,
    commonInferenceOptions(args),
  );
  const inferredTypes = new Map(
    [...metadataHeaders, ...sourceHeaders].map((header, index) => [
      header,
      inferredSchemaType(inferred[index]),
    ]),
  );
  const resolved = resolveInputSchema({
    schema,
    metadataHeaders,
    sourceHeaders,
    inferredTypes,
  });
  const rejectWriter = await prepareRejectWriter(options, context);
  try {
    const rows: string[][] = [];
    let fatalError: string | undefined;
    sourceLoop: for (const input of loaded) {
      for (const item of input.rows) {
        counters.read += 1;
        const raw = logicalRecord(input.headers, item.record, resolved.headers, input.metadata);
        const issues = rowShapeIssues(item.record, input.headers);
        const validated = validateSchemaRecord(raw, resolved, commonInferenceOptions(args));
        issues.push(...validated.issues);
        if (issues.length > 0) {
          counters.rejected += 1;
          if (options.onInvalid === 'collect') {
            if (!rejectWriter) throw new Error('collect mode requires a rejects writer');
            await rejectWriter.write(
              `${JSON.stringify({ source: input.path ?? '<stdin>', line: item.line, values: raw, metadata: input.metadata, issues })}\n`,
            );
          }
          if (options.onInvalid === 'fail') {
            fatalError = invalidRecordMessage(input.path, item.line, issues);
            break sourceLoop;
          }
          continue;
        }
        counters.accepted += 1;
        rows.push(validated.values);
      }
    }
    if (fatalError) {
      await rejectWriter?.discard();
      return { stdout: '', exitCode: 1, error: fatalError };
    }
    if (rejectWriter) await publishAtomicOutput(await rejectWriter.finish());
    return {
      stdout: stackOutput(resolved.headers, rows, args),
      exitCode: invalidExitCode(options, counters),
    };
  } finally {
    await rejectWriter?.discard().catch(() => undefined);
  }
};
