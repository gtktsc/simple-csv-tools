import { resolve } from 'node:path';

import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import { CliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import { commonDialect, commonInferenceOptions } from '@cli/options';
import {
  type AtomicOutputWriter,
  createAtomicOutputWriter,
  prepareAtomicOutputTarget,
  publishAtomicOutput,
} from '@cli/output';
import { type CliContext, type CliResult } from '@cli/run';
import { type SchemaCommandOptions } from '@cli/schema-options';
import type { SchemaSqlCounters, SchemaSqlState, SqlColumnType } from '@csv-types/csvsql';
import { inferTypedColumnTypes, type TypedColumnType } from '@services/inference/typed';
import { type InputManifest } from '@services/input-manifest';
import { csvSniffWarning, type CsvTable, parseCsv, valueAt } from '@services/parsing/csv';
import {
  type InputSchemaType,
  loadInputSchema,
  resolveInputSchema,
  type SchemaIssue,
  validateSchemaRecord,
} from '@services/schema/input-schema';

/**
 * Loads manifest sources into one logical table while retaining row provenance.
 *
 * @param {InputManifest} manifest - Validated source and metadata manifest.
 * @param {CsvsqlArgs} args - CSV dialect and encoding options.
 * @param {CliContext} context - Working directory and input policy.
 * @param {SchemaSqlState} state - Mutable schema counters and provenance registry.
 * @returns {Promise<{ input: string; table: CsvTable; stderr: string }>} Unified table and warnings.
 */
export const loadSqlManifestInput = async (
  manifest: InputManifest,
  args: CsvsqlArgs,
  context: CliContext,
  state: SchemaSqlState,
): Promise<{ input: string; table: CsvTable; stderr: string }> => {
  const loaded: Array<{
    source: (typeof manifest.sources)[number];
    table: CsvTable;
  }> = [];
  let stderr = '';
  for (const source of manifest.sources) {
    const input = await readCommandInput(source.path, context, args.encoding);
    const inputOptions = { ...args, stdinTextMode: false };
    stderr += csvSniffWarning(input, inputOptions);
    const table = parseCsv(input, commonDialect(inputOptions));
    resolveInputSchema({
      schema: state.schema,
      metadataHeaders: manifest.metadataHeaders,
      sourceHeaders: table.headers,
      strict: state.options.strictSchema,
    });
    loaded.push({ source, table });
  }

  const sourceHeaders = [...new Set(loaded.flatMap(({ table }) => table.headers))];
  const headers = [...manifest.metadataHeaders, ...sourceHeaders];
  const rows: string[][] = [];
  for (const { source, table } of loaded) {
    for (const [index, sourceRow] of table.rows.entries()) {
      const row = [
        ...manifest.metadataHeaders.map((header) => source.metadata[header] ?? ''),
        ...sourceHeaders.map((header) => valueAt(sourceRow, table.headers.lastIndexOf(header))),
      ];
      rows.push(row);
      state.rowOrigins.set(row, {
        source: source.path,
        line: index + (args.noHeaderRow ? 1 : 2) + (args.skipLines ?? 0),
        metadata: source.metadata,
        issues: sqlRowShapeIssues(sourceRow, table.headers),
      });
    }
  }
  return { input: '', table: { headers, rows }, stderr };
};

/** Signals fail-fast rejection of a schema-invalid SQL import record. */
export class InvalidSchemaSqlRecordError extends Error {}

/**
 * Initializes schema validation state and an optional atomic reject writer.
 *
 * @param {SchemaCommandOptions} options - Schema and invalid-record policy.
 * @param {CliContext} context - Working directory and output safety policy.
 * @returns {Promise<SchemaSqlState>} Mutable state for one csvsql invocation.
 */
export const createSchemaSqlState = async (
  options: SchemaCommandOptions,
  context: CliContext,
): Promise<SchemaSqlState> => {
  const schema = options.schema ? await loadInputSchema(options.schema, context.cwd) : undefined;
  let rejectWriter: AtomicOutputWriter | undefined;
  if (options.onInvalid === 'collect' && options.rejects) {
    const target = await prepareAtomicOutputTarget(options.rejects, {
      cwd: context.cwd,
      force: context.outputOptions?.force ?? false,
      mkdir: context.outputOptions?.mkdir ?? false,
    });
    const mainOutput = context.outputOptions?.output;
    if (mainOutput && mainOutput !== '-' && resolve(context.cwd, mainOutput) === target.path) {
      throw new CliError('--rejects path must differ from --output');
    }
    rejectWriter = await createAtomicOutputWriter(target);
  }
  return {
    options,
    schema,
    counters: { read: 0, accepted: 0, rejected: 0 },
    rejectWriter,
    metadataHeaders: [],
    rowOrigins: new Map(),
  };
};

/**
 * Finalizes reject publication, counters, and invalid-data exit status.
 *
 * @param {CliResult} result - Underlying csvsql result.
 * @param {SchemaSqlState} state - Completed validation state.
 * @returns {Promise<CliResult>} Result with counters and schema exit semantics.
 */
export const finishSchemaSqlResult = async (
  result: CliResult,
  state: SchemaSqlState,
): Promise<CliResult> => {
  if (result.exitCode !== 0) {
    await state.rejectWriter?.discard();
    return { ...result, stderr: `${result.stderr}${recordSummary(state.counters)}` };
  }
  if (state.rejectWriter) await publishAtomicOutput(await state.rejectWriter.finish());
  const rejectedExit = state.counters.rejected > 0 && !state.options.allowInvalid ? 3 : 0;
  return {
    ...result,
    exitCode: rejectedExit,
    stderr: `${result.stderr}${recordSummary(state.counters)}`,
  };
};

/**
 * Resolves, validates, and normalizes one table against the active input schema.
 *
 * @param {CsvTable} table - Parsed source table.
 * @param {string | undefined} path - Source filename or stdin sentinel.
 * @param {CsvsqlArgs} args - Inference, locale, and dialect options.
 * @param {SchemaSqlState} state - Mutable counters, schema, and reject writer.
 * @returns {Promise<{ table: CsvTable; columnTypes: SqlColumnType[]; decimalScales: Map<number, number> }>} Valid rows and SQL column contracts.
 */
export const applySchemaToSqlTable = async (
  table: CsvTable,
  path: string | undefined,
  args: CsvsqlArgs,
  state: SchemaSqlState,
): Promise<{
  table: CsvTable;
  columnTypes: SqlColumnType[];
  decimalScales: Map<number, number>;
}> => {
  const inferredTypes = inferredSqlSchemaTypes(table, args, state);
  const resolved = resolveInputSchema({
    schema: state.schema,
    metadataHeaders: state.metadataHeaders,
    sourceHeaders: table.headers.slice(state.metadataHeaders.length),
    strict: state.options.strictSchema,
    inferredTypes,
  });
  const rows = await validateSqlSchemaRows(table, path, args, state, resolved);
  const columnTypes = resolved.columns.map(({ type }) => type as SqlColumnType);
  const decimalScales = new Map<number, number>();
  resolved.columns.forEach((column, index) => {
    if (column.type === 'decimal') {
      if (column.scale === undefined) throw new Error('decimal schema scale is missing');
      decimalScales.set(index, column.scale);
    }
  });
  return { table: { headers: [...resolved.headers], rows }, columnTypes, decimalScales };
};

const inferredSqlSchemaTypes = (
  table: CsvTable,
  args: CsvsqlArgs,
  state: SchemaSqlState,
): ReadonlyMap<string, InputSchemaType> | undefined =>
  state.options.inferSchema
    ? new Map(
        table.headers.map((header, index) => {
          const inferred = inferTypedColumnTypes(
            table.rows,
            table.headers.length,
            commonInferenceOptions(args),
          )[index];
          return [header, schemaTypeFromInference(inferred)] as const;
        }),
      )
    : undefined;

const validateSqlSchemaRows = async (
  table: CsvTable,
  path: string | undefined,
  args: CsvsqlArgs,
  state: SchemaSqlState,
  resolved: ReturnType<typeof resolveInputSchema>,
): Promise<string[][]> => {
  const rows: string[][] = [];
  for (const [rowIndex, row] of table.rows.entries()) {
    const values = await validateSqlSchemaRow(
      row,
      rowIndex,
      table.headers,
      path,
      args,
      state,
      resolved,
    );
    if (values) rows.push(values);
  }
  return rows;
};

const validateSqlSchemaRow = async (
  row: string[],
  rowIndex: number,
  headers: readonly string[],
  path: string | undefined,
  args: CsvsqlArgs,
  state: SchemaSqlState,
  resolved: ReturnType<typeof resolveInputSchema>,
): Promise<string[] | undefined> => {
  state.counters.read += 1;
  const raw = Object.fromEntries(
    resolved.headers.map((header) => [header, valueAt(row, headers.lastIndexOf(header))]),
  );
  const origin = state.rowOrigins.get(row);
  const issues = origin ? [...origin.issues] : sqlRowShapeIssues(row, headers);
  const validated = validateSchemaRecord(raw, resolved, commonInferenceOptions(args));
  issues.push(...validated.issues);
  if (issues.length === 0) {
    state.counters.accepted += 1;
    return validated.values;
  }
  state.counters.rejected += 1;
  const line = sqlSchemaRecordLine(origin?.line, rowIndex, args);
  const source = origin?.source ?? path ?? '<stdin>';
  if (state.options.onInvalid === 'collect') {
    await writeSqlSchemaReject(state.rejectWriter, source, line, raw, origin?.metadata, issues);
  }
  if (state.options.onInvalid === 'fail')
    throw new InvalidSchemaSqlRecordError(
      `${source}:${line}: invalid record: ${issues.map((issue) => `${issue.column}: ${issue.message}`).join('; ')}`,
    );
  return undefined;
};

const sqlSchemaRecordLine = (
  originLine: number | undefined,
  index: number,
  args: CsvsqlArgs,
): number => originLine ?? index + (args.noHeaderRow ? 1 : 2) + (args.skipLines ?? 0);

const writeSqlSchemaReject = async (
  writer: AtomicOutputWriter | undefined,
  source: string,
  line: number,
  values: Record<string, string>,
  metadata: Readonly<Record<string, string>> | undefined,
  issues: readonly SchemaIssue[],
): Promise<void> => {
  if (!writer) throw new Error('collect mode requires a rejects writer');
  await writer.write(
    `${JSON.stringify({ source, line, values, metadata: metadata ?? {}, issues })}\n`,
  );
};

const schemaTypeFromInference = (type: TypedColumnType | undefined): InputSchemaType =>
  type === 'boolean' || type === 'number' || type === 'date' || type === 'datetime' ? type : 'text';

const sqlRowShapeIssues = (row: readonly string[], headers: readonly string[]): SchemaIssue[] =>
  row.length > headers.length
    ? [
        {
          column: '<record>',
          value: row.slice(headers.length).join(','),
          code: 'extra_columns',
          message: 'record contains fields outside the source header',
        },
      ]
    : [];

/**
 * Formats deterministic schema-processing counters.
 *
 * @param {SchemaSqlCounters} counters - Read, accepted, and rejected totals.
 * @returns {string} Newline-terminated summary.
 */
export const recordSummary = (counters: SchemaSqlCounters): string =>
  `records: read=${counters.read} accepted=${counters.accepted} rejected=${counters.rejected}\n`;

/**
 * Enforces a required manifest option after staged argument parsing.
 *
 * @param {string | undefined} value - Parsed option value.
 * @param {string} option - Option name used in errors.
 * @returns {string} Present value.
 */
export const requiredManifestValue = (value: string | undefined, option: string): string => {
  if (value === undefined) throw new CliError(`${option} is required`);
  return value;
};
