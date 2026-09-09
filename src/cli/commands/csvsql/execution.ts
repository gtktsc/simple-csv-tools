import {
  executeExternalSqlStatements,
  executeExternalSqlWorkflow,
  stringifyExternalSqlRows,
} from '@adapters/sql/backends';
import type { ResolvedSqlEngineOptions } from '@adapters/sql/options';
import { executeCsvsqlQueries, readCsvsqlQueries } from '@cli/commands/csvsql/query';
import {
  executeCsvsqlInsertWithSqlite,
  executeCsvsqlQueriesWithSqlite,
  executeCsvsqlWithSqliteDb,
} from '@cli/commands/csvsql/sqlite';
import { databaseStatements } from '@cli/commands/csvsql/statements';
import type { CsvsqlArgs } from '@cli/commands/csvsql-args';
import type { CliContext, CliResult } from '@cli/run';
import type { QueryTable } from '@csv-types/csvsql';

/**
 * Dispatches materialized tables to SQL text, local queries, or database execution.
 *
 * @param {CsvsqlArgs} args - Runtime query and database options.
 * @param {CsvsqlArgs} ddlArgs - Dialect options used to generate statements.
 * @param {readonly string[]} statements - Generated create and insert statements.
 * @param {readonly string[]} materializedTableNames - Tables populated by the statements.
 * @param {QueryTable[]} queryTables - In-memory tables for fallback queries.
 * @param {string} stderr - Input warnings accumulated during materialization.
 * @param {CliContext} context - Working directory and injectable inputs.
 * @param {ResolvedSqlEngineOptions} engineOptions - External driver configuration.
 * @returns {Promise<CliResult>} SQL text or query result with diagnostics.
 */
export const executeMaterializedCsvsql = async (
  args: CsvsqlArgs,
  ddlArgs: CsvsqlArgs,
  statements: readonly string[],
  materializedTableNames: readonly string[],
  queryTables: QueryTable[],
  stderr: string,
  context: CliContext,
  engineOptions: ResolvedSqlEngineOptions,
): Promise<CliResult> => {
  if (args.query && args.db) {
    return executeCsvsqlDatabaseQuery(
      ddlArgs,
      statements,
      materializedTableNames,
      stderr,
      context,
      args.db,
      engineOptions,
    );
  }
  if (args.query) {
    return {
      exitCode: 0,
      stdout:
        (await executeCsvsqlQueriesWithSqlite(queryTables, args, context.cwd)) ??
        executeCsvsqlQueries(queryTables, args, context.cwd),
      stderr,
    };
  }
  if (args.db) {
    return executeCsvsqlDatabaseInsert(
      ddlArgs,
      statements,
      materializedTableNames,
      stderr,
      context,
      args.db,
      engineOptions,
    );
  }
  return {
    exitCode: 0,
    stdout: statements.length > 0 ? `${args.addBom ? '\uFEFF' : ''}${statements.join('\n')}\n` : '',
    stderr,
  };
};

const executeCsvsqlDatabaseQuery = async (
  ddlArgs: CsvsqlArgs,
  statements: readonly string[],
  tableNames: readonly string[],
  stderr: string,
  context: CliContext,
  database: string,
  engineOptions: ResolvedSqlEngineOptions,
): Promise<CliResult> => {
  const sqlite = await executeCsvsqlWithSqliteDb(statements, tableNames, ddlArgs, context.cwd);
  if (sqlite) return { ...sqlite, stderr: `${stderr}${sqlite.stderr}` };
  const external = await executeCsvsqlWithExternalDb(
    statements,
    tableNames,
    ddlArgs,
    database,
    context.cwd,
    engineOptions,
  );
  return { ...external, stderr: `${stderr}${external.stderr}` };
};

const executeCsvsqlDatabaseInsert = async (
  ddlArgs: CsvsqlArgs,
  statements: readonly string[],
  tableNames: readonly string[],
  stderr: string,
  context: CliContext,
  database: string,
  engineOptions: ResolvedSqlEngineOptions,
): Promise<CliResult> => {
  const sqlite = await executeCsvsqlInsertWithSqlite(statements, tableNames, ddlArgs, context.cwd);
  if (sqlite) return { ...sqlite, stderr: `${stderr}${sqlite.stderr}` };
  const external = await executeCsvsqlInsertWithExternalDb(
    statements,
    tableNames,
    ddlArgs,
    database,
    engineOptions,
  );
  return { ...external, stderr: `${stderr}${external.stderr}` };
};

const executeCsvsqlInsertWithExternalDb = async (
  statements: readonly string[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
  connectionString: string,
  engineOptions: ResolvedSqlEngineOptions,
): Promise<CliResult> => {
  await executeExternalSqlStatements(
    connectionString,
    databaseStatements(statements, tableNames, args),
    engineOptions,
  );
  return { exitCode: 0, stdout: '', stderr: '' };
};

const executeCsvsqlWithExternalDb = async (
  statements: readonly string[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
  connectionString: string,
  cwd: string,
  engineOptions: ResolvedSqlEngineOptions,
): Promise<CliResult> => {
  const queries = readCsvsqlQueries(args, cwd);
  const lastResult = await executeExternalSqlWorkflow(
    connectionString,
    databaseStatements(statements, tableNames, args),
    queries,
    engineOptions,
  );
  return {
    exitCode: 0,
    stdout: lastResult ? stringifyExternalSqlRows(lastResult) : '',
    stderr: '',
  };
};
