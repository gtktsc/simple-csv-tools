import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { loadNodeSqlite } from '@adapters/sql/sqlite';
import { parseCsvsqlArgs, rejectColumnTyping } from '@cli/commands/csvsql-args';
import { createWorkflowTable, importWorkflowRows } from '@cli/commands/csvsql-script/database';
import {
  registerDecimalFunctions,
  requiredWorkflowValue,
} from '@cli/commands/csvsql-script/helpers';
import {
  inferWorkflowTypes,
  openWorkflowInputs,
  positionalWorkflowSources,
  validateSourceSchemas,
} from '@cli/commands/csvsql-script/input';
import { CliError } from '@cli/errors';
import type { InputManifestCommandOptions } from '@cli/input-manifest-options';
import {
  type AtomicOutputWriter,
  createAtomicOutputWriter,
  prepareAtomicOutputTarget,
} from '@cli/output';
import type { CliContext } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type { SqlWorkflowOptions } from '@cli/sql-workflow-options';
import { requireTextColumns } from '@cli/text-columns';
import type {
  ImportConfiguration,
  OpenWorkflowInput,
  PreparedResultTarget,
  QueryConfiguration,
  SqliteDatabaseCompat,
  WorkflowConfiguration,
  WorkflowCounters,
} from '@csv-types/csvsql-script';
import { readInputManifest } from '@services/input-manifest';
import {
  type InputSchemaType,
  loadInputSchema,
  resolveInputSchema,
} from '@services/schema/input-schema';

/**
 * Creates and populates a temporary SQLite database from validated workflow sources.
 *
 * @param {string} databasePath - Private temporary database path.
 * @param {ImportConfiguration} configuration - Sources, schema, table, and parsing options.
 * @param {SchemaCommandOptions} schemaOptions - Validation and inference policy.
 * @param {CliContext} context - Working directory and input policy.
 * @param {WorkflowCounters} counters - Mutable record totals.
 * @returns {Promise<SqliteDatabaseCompat>} Open populated database owned by the caller.
 */
export const importWorkflowDatabase = async (
  databasePath: string,
  configuration: ImportConfiguration,
  schemaOptions: SchemaCommandOptions,
  context: CliContext,
  counters: WorkflowCounters,
): Promise<SqliteDatabaseCompat> => {
  const sqlite = await loadNodeSqlite();
  if (!sqlite) throw new Error('local SQLite is unavailable');
  const database = new sqlite.DatabaseSync(databasePath) as SqliteDatabaseCompat;
  const inputs: OpenWorkflowInput[] = [];
  try {
    registerDecimalFunctions(database);
    const opened = await openWorkflowInputs(configuration.sources, configuration.args, context);
    inputs.push(...opened);
    const sourceHeaders = [...new Set(opened.flatMap(({ headers }) => headers))];
    validateSourceSchemas(opened, configuration, schemaOptions);
    requireTextColumns(configuration.args, [sourceHeaders]);
    const inferSourceColumns =
      schemaOptions.inferSchema ||
      (configuration.schema === undefined && !configuration.args.noInference);
    let inferredTypes: ReadonlyMap<string, InputSchemaType> | undefined;
    let importInputs = opened;
    if (inferSourceColumns) {
      inferredTypes = await inferWorkflowTypes(
        opened,
        schemaOptions.inferSchema ? configuration.metadataHeaders : [],
        sourceHeaders,
        configuration.args,
      );
      importInputs = await openWorkflowInputs(configuration.sources, configuration.args, context);
      inputs.push(...importInputs);
    }
    const resolved = resolveInputSchema({
      schema: configuration.schema,
      metadataHeaders: configuration.metadataHeaders,
      sourceHeaders,
      strict: schemaOptions.strictSchema,
      inferredTypes,
    });
    createWorkflowTable(database, configuration.tableName, resolved);
    await importWorkflowRows(
      database,
      configuration.tableName,
      importInputs,
      resolved,
      sourceHeaders,
      configuration,
      schemaOptions,
      counters,
    );
    return database;
  } catch (error) {
    database.close();
    throw error;
  } finally {
    await Promise.allSettled(inputs.map(async ({ iterator }) => iterator.return?.()));
  }
};

/**
 * Validates a script workflow and prepares collision-safe atomic output targets.
 *
 * @param {SqlWorkflowOptions} workflow - Script and result publication options.
 * @param {SchemaCommandOptions} schemaOptions - Schema and reject policy.
 * @param {InputManifestCommandOptions} manifestOptions - Source manifest options.
 * @param {CliContext} context - Working directory and output safety policy.
 * @param {string} temporaryDirectory - Private directory for staged stdout and stdin.
 * @returns {Promise<WorkflowConfiguration>} Fully resolved import and publication contract.
 */
export const prepareWorkflowConfiguration = async (
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
  temporaryDirectory: string,
): Promise<WorkflowConfiguration> => {
  const args = await parseCsvsqlArgs(workflow.argv);
  if (schemaOptions.active || manifestOptions.active) rejectColumnTyping(args);
  validateScriptWorkflowArgs(args, manifestOptions, context);
  const scriptPath = requiredWorkflowValue(workflow.script, '--script');
  const script = await readFile(resolve(context.cwd, scriptPath), 'utf8');
  const { schema, manifest, sources } = await loadWorkflowSources(
    args,
    schemaOptions,
    manifestOptions,
    context,
    temporaryDirectory,
  );
  const force = context.outputOptions?.force ?? false;
  const makeDirectories = context.outputOptions?.mkdir ?? false;
  const resultTargets = await prepareWorkflowResultTargets(
    workflow,
    temporaryDirectory,
    context.cwd,
    force,
    makeDirectories,
  );
  const executionManifestTarget = await prepareAtomicOutputTarget(
    requiredWorkflowValue(workflow.executionManifest, '--execution-manifest'),
    {
      cwd: context.cwd,
      force,
      mkdir: makeDirectories,
    },
  );
  const publicPaths = [
    ...resultTargets.filter(({ stdout }) => !stdout).map(({ target }) => target.path),
    executionManifestTarget.path,
  ];
  if (new Set(publicPaths).size !== publicPaths.length)
    throw new CliError('result and execution manifest paths must be unique');
  const rejectWriter = await prepareScriptRejectWriter(
    schemaOptions,
    context.cwd,
    force,
    makeDirectories,
    publicPaths,
  );
  return {
    args,
    schema,
    metadataHeaders: manifest?.metadataHeaders ?? [],
    sources,
    tableName: args.tables ?? 'lines',
    script,
    resultTargets,
    executionManifestTarget,
    rejectWriter,
  };
};

const validateScriptWorkflowArgs = (
  args: Awaited<ReturnType<typeof parseCsvsqlArgs>>,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
): void => {
  if (args.query) throw new CliError('--script excludes --query and --query-file');
  if (args.db || args.dialect) throw new CliError('--script supports local SQLite only');
  if (context.outputOptions?.output !== undefined) throw new CliError('--script excludes --output');
  if (args.tables?.includes(',')) throw new CliError('--script accepts at most one --tables name');
  if (manifestOptions.active && args._.length > 0)
    throw new CliError('--inputs excludes positional files');
};

const loadWorkflowSources = async (
  args: Awaited<ReturnType<typeof parseCsvsqlArgs>>,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
  temporaryDirectory: string,
) => {
  const schema = schemaOptions.schema
    ? await loadInputSchema(schemaOptions.schema, context.cwd)
    : undefined;
  const manifest = manifestOptions.active
    ? await readInputManifest({
        path: requiredWorkflowValue(manifestOptions.inputs, '--inputs'),
        pathColumn: requiredWorkflowValue(manifestOptions.pathColumn, '--path-column'),
        metadata: manifestOptions.metadata,
        cwd: context.cwd,
      })
    : undefined;
  const sources = manifest
    ? manifest.sources.map(({ path, metadata }) => ({ path, source: path, metadata }))
    : await positionalWorkflowSources(args, context, temporaryDirectory);
  return { schema, manifest, sources };
};

const prepareWorkflowResultTargets = async (
  workflow: SqlWorkflowOptions,
  temporaryDirectory: string,
  cwd: string,
  force: boolean,
  mkdir: boolean,
): Promise<PreparedResultTarget[]> => {
  const targets: PreparedResultTarget[] = [];
  for (const result of workflow.results) {
    const stdout = result.path === '-';
    const target = stdout
      ? { path: join(temporaryDirectory, `stdout-${targets.length}.csv`), force: true }
      : await prepareAtomicOutputTarget(result.path, { cwd, force, mkdir });
    targets.push({ ...result, target, stdout });
  }
  return targets;
};

const prepareScriptRejectWriter = async (
  options: SchemaCommandOptions,
  cwd: string,
  force: boolean,
  mkdir: boolean,
  publicPaths: readonly string[],
): Promise<AtomicOutputWriter | undefined> => {
  if (options.onInvalid !== 'collect' || !options.rejects) return undefined;
  const target = await prepareAtomicOutputTarget(options.rejects, { cwd, force, mkdir });
  if (publicPaths.includes(target.path))
    throw new CliError('--rejects path must differ from result and execution manifest paths');
  return createAtomicOutputWriter(target);
};

/**
 * Validates a streaming query workflow and resolves its sources, schema, and queries.
 *
 * @param {SqlWorkflowOptions} workflow - Query-file and publication options.
 * @param {SchemaCommandOptions} schemaOptions - Schema and reject policy.
 * @param {InputManifestCommandOptions} manifestOptions - Source manifest options.
 * @param {CliContext} context - Working directory and output safety policy.
 * @param {string} temporaryDirectory - Private directory for materialized stdin.
 * @returns {Promise<QueryConfiguration>} Fully resolved bounded-memory query contract.
 */
export const prepareQueryConfiguration = async (
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
  temporaryDirectory: string,
): Promise<QueryConfiguration> => {
  const args = await parseCsvsqlArgs(workflow.argv);
  validateQueryWorkflowArgs(args, workflow, manifestOptions);
  const queries = await loadWorkflowQueries(workflow, args, context.cwd);
  if (queries.length === 0) throw new CliError('streaming query workflow requires a query');
  const { schema, manifest, sources } = await loadWorkflowSources(
    args,
    schemaOptions,
    manifestOptions,
    context,
    temporaryDirectory,
  );
  const rejectWriter = await prepareQueryRejectWriter(schemaOptions, context);
  return {
    args,
    schema,
    metadataHeaders: manifest?.metadataHeaders ?? [],
    sources,
    tableName: args.tables ?? (manifest ? 'lines' : defaultQueryTableName(args._[0])),
    queries,
    rejectWriter,
  };
};

const validateQueryWorkflowArgs = (
  args: Awaited<ReturnType<typeof parseCsvsqlArgs>>,
  workflow: SqlWorkflowOptions,
  manifestOptions: InputManifestCommandOptions,
): void => {
  if (args.db || args.dialect)
    throw new CliError('streaming query workflow supports local SQLite only');
  if (args.tables?.includes(','))
    throw new CliError('streaming query workflow accepts at most one --tables name');
  if (manifestOptions.active && args._.length > 0)
    throw new CliError('--inputs excludes positional files');
  if (workflow.queryFile && args.query)
    throw new CliError('--query-file and --query are mutually exclusive');
};

const loadWorkflowQueries = async (
  workflow: SqlWorkflowOptions,
  args: Awaited<ReturnType<typeof parseCsvsqlArgs>>,
  cwd: string,
): Promise<string[]> => {
  const texts = workflow.queryFile
    ? [await readFile(resolve(cwd, workflow.queryFile), 'utf8')]
    : await Promise.all(
        (Array.isArray(args.query) ? args.query : [args.query])
          .filter((query): query is string => Boolean(query))
          .map((query) => readQueryArgument(query, cwd)),
      );
  return texts
    .flatMap((query) => query.split(args.sqlDelimiter))
    .map((query) => query.trim())
    .filter(Boolean);
};

const prepareQueryRejectWriter = async (
  options: SchemaCommandOptions,
  context: CliContext,
): Promise<AtomicOutputWriter | undefined> => {
  if (options.onInvalid !== 'collect' || !options.rejects) return undefined;
  const target = await prepareAtomicOutputTarget(options.rejects, {
    cwd: context.cwd,
    force: context.outputOptions?.force ?? false,
    mkdir: context.outputOptions?.mkdir ?? false,
  });
  const mainOutput = context.outputOptions?.output;
  if (mainOutput && mainOutput !== '-' && resolve(context.cwd, mainOutput) === target.path)
    throw new CliError('--rejects path must differ from --output');
  return createAtomicOutputWriter(target);
};

const readQueryArgument = async (query: string, cwd: string): Promise<string> => {
  const path = resolve(cwd, query);
  return existsSync(path) ? readFile(path, 'utf8') : query;
};

const defaultQueryTableName = (path: unknown): string => {
  if (typeof path !== 'string' || path === '-') return 'stdin';
  const filename = path.split(/[\\/]/).at(-1) ?? path;
  return filename.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9_]/g, '_');
};
