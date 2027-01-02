import { externalSqlBackendName } from '@adapters/sql/backends';
import {
  parseSqlOptionPairs,
  type ResolvedSqlEngineOptions,
  resolveEngineOptions,
} from '@adapters/sql/options';
import { sqliteDatabaseName } from '@adapters/sql/sqlite';
import { executeMaterializedCsvsql } from '@cli/commands/csvsql/execution';
import {
  createTableStatement,
  csvsqlArgError,
  csvsqlInsertWithoutDbError,
  defaultTableName,
  insertVerb,
  qualifiedTableName,
  quoteIdent,
  sqlValue,
  validateCsvsqlArgs,
} from '@cli/commands/csvsql/generation';
import {
  applySchemaToSqlTable,
  createSchemaSqlState,
  finishSchemaSqlResult,
  InvalidSchemaSqlRecordError,
  loadSqlManifestInput,
  recordSummary,
  requiredManifestValue,
} from '@cli/commands/csvsql/schema';
import { type CsvsqlArgs, parseCsvsqlArgs, rejectColumnTyping } from '@cli/commands/csvsql-args';
import { runCsvsqlScript, runCsvsqlStreamingQuery } from '@cli/commands/csvsql-script';
import { normalizeTypedHeaders, validateTypedRows } from '@cli/commands/helpers';
import { CliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import {
  type InputManifestCommandOptions,
  parseInputManifestCommandOptions,
} from '@cli/input-manifest-options';
import { commonDialect, commonInferenceOptions } from '@cli/options';
import {
  type CliContext,
  type CliResult,
  type CliStreamResult,
  collectCliStreamResult,
} from '@cli/run';
import { parseSchemaCommandOptions, type SchemaCommandOptions } from '@cli/schema-options';
import { parseSqlWorkflowOptions } from '@cli/sql-workflow-options';
import { columnOptions, requireTextColumns, resolveTextColumns } from '@cli/text-columns';
import type { QueryTable, SchemaSqlState, SqlColumnType } from '@csv-types/csvsql';
import { isNullLike } from '@helpers/nulls';
import { inferTypedColumnTypes } from '@services/inference/typed';
import { int64Text } from '@services/inference/whole-numbers';
import { readInputManifest } from '@services/input-manifest';
import { csvSniffWarning, parseCsv, valueAt } from '@services/parsing/csv';

/**
 * Runs SQL generation, database import, query, or schema-aware workflow modes.
 *
 * @param {string[]} argv - Raw csvsql arguments.
 * @param {CliContext} context - Working directory, inputs, and output policy.
 * @returns {Promise<CliResult>} SQL or query output, diagnostics, and exit status.
 */
export const csvsql = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const schemaOptions = parseSchemaCommandOptions(argv);
  const manifestOptions = parseInputManifestCommandOptions(schemaOptions.argv);
  const workflow = parseSqlWorkflowOptions(manifestOptions.argv);
  if (workflow.script) {
    return collectCliStreamResult(
      runCsvsqlScript(workflow, schemaOptions, manifestOptions, context),
    );
  }
  const parsedWorkflowArgs =
    workflow.queryFile || schemaOptions.active || manifestOptions.active
      ? await parseCsvsqlArgs(workflow.argv)
      : undefined;
  if (parsedWorkflowArgs && (schemaOptions.active || manifestOptions.active))
    rejectColumnTyping(parsedWorkflowArgs);
  if (
    parsedWorkflowArgs &&
    shouldUseStreamingQuery(workflow, schemaOptions, manifestOptions, parsedWorkflowArgs)
  ) {
    return collectCliStreamResult(
      runCsvsqlStreamingQuery(workflow, schemaOptions, manifestOptions, context),
    );
  }
  let commandArgv = workflow.argv;
  if (workflow.queryFile) {
    if (parsedWorkflowArgs?.query)
      throw new CliError('--query-file and --query are mutually exclusive');
    commandArgv = [...commandArgv, '--query', workflow.queryFile];
  }
  if (!schemaOptions.active && !manifestOptions.active) return csvsqlLegacy(commandArgv, context);

  return runSchemaCsvsql(commandArgv, schemaOptions, manifestOptions, context);
};

const runSchemaCsvsql = async (
  argv: string[],
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
): Promise<CliResult> => {
  const state = await createSchemaSqlState(schemaOptions, context);
  try {
    const result = await csvsqlLegacy(argv, context, state, manifestOptions);
    return await finishSchemaSqlResult(result, state);
  } catch (error) {
    try {
      await state.rejectWriter?.discard();
    } catch {
      // Ignore reject-file cleanup errors so they do not mask the schema-processing error.
    }
    if (error instanceof InvalidSchemaSqlRecordError) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `${error.message}\n${recordSummary(state.counters)}`,
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    const summary = recordSummary(state.counters).trimEnd();
    throw new CliError(`${message}\n${summary}`, error instanceof CliError ? error.exitCode : 1, {
      cause: error,
    });
  }
};

/**
 * Exposes bounded-memory script and eligible query workflows to the process runner.
 *
 * Other modes transparently adapt the buffered command result to stream channels.
 *
 * @param {string[]} argv - Raw csvsql arguments.
 * @param {CliContext} context - Working directory, inputs, and output policy.
 * @returns {CliStreamResult} Lazy output, diagnostics, and eventual exit status.
 */
export const csvsqlStream = (argv: string[], context: CliContext): CliStreamResult => {
  return deferredStreamResult(
    (async () => {
      const schemaOptions = parseSchemaCommandOptions(argv);
      const manifestOptions = parseInputManifestCommandOptions(schemaOptions.argv);
      const workflow = parseSqlWorkflowOptions(manifestOptions.argv);
      if (workflow.script)
        return runCsvsqlScript(workflow, schemaOptions, manifestOptions, context);
      const args = await parseCsvsqlArgs(workflow.argv);
      if (schemaOptions.active || manifestOptions.active) rejectColumnTyping(args);
      if (shouldUseStreamingQuery(workflow, schemaOptions, manifestOptions, args)) {
        return runCsvsqlStreamingQuery(workflow, schemaOptions, manifestOptions, context);
      }
      return bufferedCsvsqlResult(csvsql(argv, context));
    })(),
  );
};

const shouldUseStreamingQuery = (
  workflow: ReturnType<typeof parseSqlWorkflowOptions>,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  args: CsvsqlArgs,
): boolean => {
  const hasQuery = workflow.queryFile !== undefined || Boolean(args.query);
  const newImportContract =
    workflow.queryFile !== undefined || schemaOptions.active || manifestOptions.active;
  const oneLogicalTable =
    manifestOptions.active || (args._.length <= 1 && !args.tables?.includes(','));
  return hasQuery && newImportContract && !args.db && !args.dialect && oneLogicalTable;
};

const deferredStreamResult = (result: Promise<CliStreamResult>): CliStreamResult => ({
  exitCode: result.then(({ exitCode }) => exitCode),
  stdout: (async function* () {
    yield* (await result).stdout;
  })(),
  stderr: (async function* () {
    yield* (await result).stderr;
  })(),
});

const bufferedCsvsqlResult = (result: Promise<CliResult>): CliStreamResult => ({
  exitCode: result.then(({ exitCode }) => exitCode),
  stdout: (async function* () {
    const value = (await result).stdout;
    if (value) yield value;
  })(),
  stderr: (async function* () {
    const value = (await result).stderr;
    if (value) yield value;
  })(),
});

const csvsqlLegacy = async (
  argv: string[],
  context: CliContext,
  schemaState?: SchemaSqlState,
  manifestOptions?: InputManifestCommandOptions,
): Promise<CliResult> => {
  const prepared = await prepareLegacyCsvsql(argv, context, schemaState, manifestOptions);
  if (prepared.kind === 'result') return prepared.result;
  const { args, paths, tableNames, ddlArgs, engineOptions, manifestInput } = prepared;
  const materialized = await materializeCsvsqlTables(
    paths,
    tableNames,
    args,
    ddlArgs,
    context,
    schemaState,
    manifestInput,
  );
  const { statements, materializedTableNames, queryTables, stderr } = materialized;
  return executeMaterializedCsvsql(
    args,
    ddlArgs,
    statements,
    materializedTableNames,
    queryTables,
    stderr,
    context,
    engineOptions,
  );
};

type CsvsqlManifest = Awaited<ReturnType<typeof readInputManifest>>;

type LegacyCsvsqlPreparation =
  | { kind: 'result'; result: CliResult }
  | {
      kind: 'run';
      args: CsvsqlArgs;
      paths: Array<string | undefined>;
      tableNames: string[];
      ddlArgs: CsvsqlArgs;
      engineOptions: ResolvedSqlEngineOptions;
      manifestInput: SqlManifestInput | undefined;
    };

const prepareLegacyCsvsql = async (
  argv: string[],
  context: CliContext,
  schemaState: SchemaSqlState | undefined,
  manifestOptions: InputManifestCommandOptions | undefined,
): Promise<LegacyCsvsqlPreparation> => {
  const args = await parseCsvsqlArgs(argv);
  const manifest = await loadOptionalCsvsqlManifest(manifestOptions, context.cwd);
  const validation = validateLegacyCsvsql(args, manifestOptions, manifest);
  if (validation) return { kind: 'result', result: validation };
  if (schemaState) schemaState.metadataHeaders = manifest?.metadataHeaders ?? [];
  const paths = legacyCsvsqlPaths(args, manifest);
  const tableNames = legacyCsvsqlTableNames(args, manifest, paths);
  const { ddlArgs, engineOptions } = legacyCsvsqlConfiguration(args, context.cwd);
  const manifestInput = await loadOptionalSqlManifestInput(manifest, args, context, schemaState);
  return { kind: 'run', args, paths, tableNames, ddlArgs, engineOptions, manifestInput };
};

const legacyCsvsqlPaths = (
  args: CsvsqlArgs,
  manifest: CsvsqlManifest | undefined,
): Array<string | undefined> =>
  manifest ? [manifest.path] : args._.length > 0 ? args._.map(String) : [undefined];

const legacyCsvsqlTableNames = (
  args: CsvsqlArgs,
  manifest: CsvsqlManifest | undefined,
  paths: readonly (string | undefined)[],
): string[] =>
  manifest ? [args.tables ?? 'lines'] : (args.tables?.split(',') ?? paths.map(defaultTableName));

const legacyCsvsqlConfiguration = (args: CsvsqlArgs, cwd: string) => {
  const databaseDialect = csvsqlDatabaseDialect(args, cwd);
  const engineOptions =
    args.db || args.query
      ? resolveEngineOptions(parseSqlOptionPairs(args.engineOption), databaseDialect)
      : {};
  const ddlArgs = args.db ? { ...args, dialect: databaseDialect ?? args.dialect } : args;
  return { ddlArgs, engineOptions };
};

const loadOptionalSqlManifestInput = async (
  manifest: CsvsqlManifest | undefined,
  args: CsvsqlArgs,
  context: CliContext,
  state: SchemaSqlState | undefined,
): Promise<SqlManifestInput | undefined> =>
  manifest && state ? loadSqlManifestInput(manifest, args, context, state) : undefined;

const loadOptionalCsvsqlManifest = async (
  options: InputManifestCommandOptions | undefined,
  cwd: string,
): Promise<CsvsqlManifest | undefined> =>
  options?.active
    ? readInputManifest({
        path: requiredManifestValue(options.inputs, '--inputs'),
        pathColumn: requiredManifestValue(options.pathColumn, '--path-column'),
        metadata: options.metadata,
        cwd,
      })
    : undefined;

const validateLegacyCsvsql = (
  args: CsvsqlArgs,
  options: InputManifestCommandOptions | undefined,
  manifest: CsvsqlManifest | undefined,
): CliResult | undefined => {
  if (options?.active && args._.length > 0)
    return csvsqlArgError('--inputs excludes positional files.');
  if (manifest && args.tables?.includes(','))
    return csvsqlArgError('--inputs accepts at most one --tables name.');
  const validation = validateCsvsqlArgs(args);
  if (validation) return validation;
  if (args.insert && !args.query && !args.db)
    return { exitCode: 2, stdout: '', stderr: `${csvsqlInsertWithoutDbError()}\n` };
  return undefined;
};

const csvsqlDatabaseDialect = (
  args: CsvsqlArgs,
  cwd: string,
): ReturnType<typeof externalSqlBackendName> | 'sqlite' | undefined => {
  if (args.db) return sqliteDatabaseName(args.db, cwd) ? 'sqlite' : externalSqlBackendName(args.db);
  return args.query ? 'sqlite' : undefined;
};

type SqlManifestInput = Awaited<ReturnType<typeof loadSqlManifestInput>>;

const materializeCsvsqlTables = async (
  paths: readonly (string | undefined)[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
  ddlArgs: CsvsqlArgs,
  context: CliContext,
  schemaState: SchemaSqlState | undefined,
  manifestInput: SqlManifestInput | undefined,
) => {
  const materializedTableNames: string[] = [];
  const statements: string[] = [];
  const queryTables: QueryTable[] = [];
  const tableHeaders: string[][] = [];
  let stderr = '';
  for (const [index, path] of paths.entries()) {
    const table = await materializeCsvsqlTable(
      path,
      tableNames[index] ?? defaultTableName(path),
      args,
      ddlArgs,
      context,
      schemaState,
      manifestInput,
    );
    stderr += table.stderr;
    tableHeaders.push(table.headers);
    if (!table.queryTable) continue;
    materializedTableNames.push(table.queryTable.name);
    queryTables.push(table.queryTable);
    statements.push(...table.statements);
  }
  requireTextColumns(args, tableHeaders);
  return { materializedTableNames, statements, queryTables, stderr };
};

const materializeCsvsqlTable = async (
  path: string | undefined,
  name: string,
  args: CsvsqlArgs,
  ddlArgs: CsvsqlArgs,
  context: CliContext,
  schemaState: SchemaSqlState | undefined,
  manifestInput: SqlManifestInput | undefined,
): Promise<{
  stderr: string;
  headers: string[];
  queryTable?: QueryTable;
  statements: string[];
}> => {
  const input = manifestInput?.input ?? (await readCommandInput(path, context, args.encoding));
  const inputOptions = {
    ...args,
    stdinTextMode: !path || path === '-',
  };
  const warning = manifestInput?.stderr ?? csvSniffWarning(input, inputOptions);
  const table = manifestInput?.table ?? parseCsv(input, commonDialect(inputOptions));
  if (!schemaState) validateTypedRows(table.headers, table.rows);
  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const source = { stderr: `${warning}${normalized.stderr}`, headers: normalized.headers };
  let normalizedTable = { ...table, headers: normalized.headers };
  if (normalizedTable.headers.length === 0) return { ...source, statements: [] };
  const typed = await resolveCsvsqlTableTypes(normalizedTable, path, args, schemaState);
  normalizedTable = typed.table;
  if (normalizedTable.rows.length === 0 && !schemaState) return { ...source, statements: [] };
  const queryTable = {
    name,
    table: normalizedTable,
    columnTypes: typed.columnTypes,
    decimalScales: typed.decimalScales,
    textColumns: typed.textColumns,
  };
  return {
    ...source,
    queryTable,
    statements: csvsqlTableStatements(queryTable, args, ddlArgs),
  };
};

const resolveCsvsqlTableTypes = async (
  table: QueryTable['table'],
  path: string | undefined,
  args: CsvsqlArgs,
  state: SchemaSqlState | undefined,
): Promise<{
  table: QueryTable['table'];
  columnTypes: SqlColumnType[];
  decimalScales: Map<number, number>;
  textColumns?: ReadonlySet<number>;
}> => {
  if (state) return applySchemaToSqlTable(table, path, args, state);
  const textColumns = resolveTextColumns(args, table.headers);
  const columnTypes = args.noInference
    ? table.headers.map(() => 'text' as const)
    : inferTypedColumnTypes(table.rows, table.headers.length, {
        ...commonInferenceOptions(args),
        textColumns,
        integers: args.integers,
      });
  return {
    ...(args.integers ? withIntegerColumns(table, columnTypes, args) : { table, columnTypes }),
    decimalScales: new Map(),
    textColumns,
  };
};

const withIntegerColumns = (
  table: QueryTable['table'],
  columnTypes: readonly SqlColumnType[],
  args: CsvsqlArgs,
): Pick<QueryTable, 'table' | 'columnTypes'> => {
  const options = commonInferenceOptions(args);
  const integerText = (value: string): string | undefined =>
    isNullLike(value, options) ? value : int64Text(value, options);
  const types = columnTypes.map((type, index) =>
    type === 'number' &&
    table.rows.every((row) => !(index in row) || integerText(row[index]) !== undefined)
      ? 'integer'
      : type,
  );
  return {
    table: {
      ...table,
      rows: table.rows.map((row) =>
        row.map((value, index) =>
          types[index] === 'integer' ? (integerText(value) ?? value) : value,
        ),
      ),
    },
    columnTypes: types,
  };
};

const csvsqlTableStatements = (
  table: QueryTable,
  args: CsvsqlArgs,
  ddlArgs: CsvsqlArgs,
): string[] => {
  const statements: string[] = [];
  if (!args.noCreate)
    statements.push(
      createTableStatement(
        table.name,
        table.table.headers,
        table.table.rows,
        ddlArgs,
        table.columnTypes,
        table.decimalScales,
        table.textColumns,
      ),
    );
  if (args.insert)
    for (const row of table.table.rows)
      statements.push(csvsqlInsertStatement(table, row, args, ddlArgs));
  return statements;
};

const csvsqlInsertStatement = (
  table: QueryTable,
  row: readonly string[],
  args: CsvsqlArgs,
  ddlArgs: CsvsqlArgs,
): string =>
  `${insertVerb(args)} INTO ${qualifiedTableName(table.name, ddlArgs)} (${table.table.headers.map((header) => quoteIdent(header, ddlArgs)).join(', ')}) VALUES (${table.table.headers.map((_, column) => sqlValue(valueAt(row, column), columnOptions(ddlArgs, table.textColumns, column), table.columnTypes[column], !(column in row))).join(', ')});`;
