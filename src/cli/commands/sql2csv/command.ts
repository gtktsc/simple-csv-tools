import { Readable } from 'node:stream';

import {
  executeExternalSqlQuery,
  externalSqlBackendName,
  type ExternalSqlQueryEvent,
  redactConnectionStringUserInfo,
  streamExternalSqlQuery,
} from '@adapters/sql/backends';
import {
  parseSqlOptionPairs,
  type ResolvedSqlEngineOptions,
  type ResolvedSqlExecutionOptions,
  resolveEngineOptions,
  resolveExecutionOptions,
} from '@adapters/sql/options';
import {
  loadNodeSqlite,
  prepareSqliteQuery,
  sqliteDatabaseName,
  sqliteOperationalErrorMessage,
} from '@adapters/sql/sqlite';
import { parseCommandArgs, positionalFile } from '@cli/commands/helpers';
import { isExternalQueryStreamable, sql2csvBackend } from '@cli/commands/sql2csv/backend';
import { parseSelectExpression, splitSelectExpressions } from '@cli/commands/sql2csv/expressions';
import {
  readQuery,
  splitUnionQueries,
  sqlWhereValue,
  uniqueSqlRows,
} from '@cli/commands/sql2csv/query';
import { executeSqliteQuery, sqliteCellToSqlCell } from '@cli/commands/sql2csv/sqlite';
import {
  externalSqlCellToSqlCell,
  stringifySql2csvRows,
  withSql2csvLineNumber,
  withSql2csvLineNumbers,
} from '@cli/commands/sql2csv/values';
import { CliError } from '@cli/errors';
import type { CliContext, CliResult, CliStreamResult } from '@cli/run';
import type { Sql2csvArgs } from '@csv-types/sql2csv';

/**
 * Executes a SQL query and converts its result set to CSV.
 *
 * @param {string[]} argv - Raw sql2csv arguments.
 * @param {CliContext} context - Working directory and injectable query input.
 * @returns {Promise<CliResult>} Query rows, diagnostics, and exit status.
 */
export const sql2csv = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseSql2csvArgs(argv);
  const options = validateSql2csvOptions(args, context.cwd);
  const query = args.query ?? (await readQuery(positionalFile(args), context, args.encoding));

  return executeSql2csv(args, options, query, context.cwd);
};

const executeSql2csv = async (
  args: Sql2csvArgs,
  options: ResolvedSql2csvOptions,
  query: string,
  cwd: string,
): Promise<CliResult> => {
  if (query.trim() === '') {
    return { exitCode: 0, stdout: '', stderr: '' };
  }
  const sqliteResult = await executeSqliteQuery(query, args, cwd);
  if (sqliteResult) {
    return sqliteResult;
  }
  if (args.db && externalSqlBackendName(args.db)) {
    const externalResult = await executeExternalSqlQuery(args.db, query, options.engine);
    if (!externalResult) {
      return { exitCode: 0, stdout: '', stderr: '' };
    }
    const valueRows = externalResult.rows.map((row) => row.map(externalSqlCellToSqlCell));
    const rows = withSql2csvLineNumbers(
      args.noHeaderRow ? valueRows : [externalResult.headers, ...valueRows],
      args.linenumbers,
    );
    return { exitCode: 0, stdout: stringifySql2csvRows(rows), stderr: '' };
  }
  if (sqliteDatabaseName(args.db, cwd) === undefined) {
    throw new Error(
      `Unsupported SQLAlchemy connection string: ${redactConnectionStringUserInfo(args.db)}`,
    );
  }

  const queryParts = splitUnionQueries(query.replace(/;+\s*$/, ''));
  if (queryParts.selects.some((select) => !/^\s*select\s+(.+?)\s*$/i.test(select))) {
    throw new CliError('simple-csv-sql2csv: error: query could not be executed.', 2);
  }
  const selectRows = queryParts.selects.map((select) => {
    const match = /^\s*select\s+(.+?)(?:\s+where\s+(.+))?\s*$/i.exec(select) as RegExpExecArray;
    return {
      expressions: splitSelectExpressions(match[1]).map(parseSelectExpression),
      include: match[2] === undefined || sqlWhereValue(match[2]),
    };
  });
  const headers = selectRows[0].expressions.map((expression) => expression.header);
  const allValueRows = selectRows
    .filter((select) => select.include)
    .map((select) => select.expressions.map((expression) => expression.value));
  const valueRows = queryParts.distinct ? uniqueSqlRows(allValueRows) : allValueRows;
  const rows = withSql2csvLineNumbers(
    args.noHeaderRow ? valueRows : [headers, ...valueRows],
    args.linenumbers,
  );
  return { exitCode: 0, stdout: stringifySql2csvRows(rows), stderr: '' };
};

const parseSql2csvArgs = (argv: string[]): Promise<Sql2csvArgs> => {
  return parseCommandArgs<Sql2csvArgs>('simple-csv-sql2csv', argv, (parser) =>
    parser
      .option('query', { type: 'string' })
      .option('db', { type: 'string', default: 'sqlite://' })
      .option('engine-option', { type: 'array', nargs: 2 })
      .option('execution-option', { type: 'array', nargs: 2 })
      .option('encoding', { alias: 'e', type: 'string', default: 'utf-8' })
      .option('linenumbers', { alias: 'l', type: 'boolean', default: false })
      .option('no-header-row', { alias: 'H', type: 'boolean', default: false }),
  );
};

type ResolvedSql2csvOptions = {
  engine: ResolvedSqlEngineOptions;
  execution: ResolvedSqlExecutionOptions;
};

const validateSql2csvOptions = (args: Sql2csvArgs, cwd: string): ResolvedSql2csvOptions => {
  const backend = sql2csvBackend(args.db, cwd);
  return {
    engine: resolveEngineOptions(parseSqlOptionPairs(args.engineOption), backend),
    execution: resolveExecutionOptions(parseSqlOptionPairs(args.executionOption)),
  };
};

type Sql2csvStreamPreparation =
  | {
      kind: 'sqlite';
      args: Sql2csvArgs;
      query: string;
      databaseName: string;
      sqlite: typeof import('node:sqlite');
    }
  | {
      kind: 'external';
      args: Sql2csvArgs;
      events: AsyncIterable<ExternalSqlQueryEvent>;
    }
  | { kind: 'buffered'; result: Promise<CliResult> };

/**
 * Streams query rows when backend and execution options support incremental results.
 *
 * @param {string[]} argv - Raw sql2csv arguments.
 * @param {CliContext} context - Working directory and injectable query input.
 * @returns {CliStreamResult} Lazy CSV and eventual exit status.
 */
export const sql2csvStream = (argv: string[], context: CliContext): CliStreamResult => {
  const preparation = prepareSql2csvStream(argv, context);
  return {
    exitCode: preparation.then(async (prepared) =>
      prepared.kind === 'buffered' ? (await prepared.result).exitCode : 0,
    ),
    stdout: sql2csvStreamOutput(preparation),
    stderr: Readable.from([]) as AsyncIterable<string>,
  };
};

const prepareSql2csvStream = async (
  argv: string[],
  context: CliContext,
): Promise<Sql2csvStreamPreparation> => {
  const args = await parseSql2csvArgs(argv);
  const options = validateSql2csvOptions(args, context.cwd);
  const query = args.query ?? (await readQuery(positionalFile(args), context, args.encoding));
  if (query.trim() === '') {
    return { kind: 'buffered', result: Promise.resolve({ exitCode: 0, stdout: '', stderr: '' }) };
  }
  const sqlite = await loadNodeSqlite();
  const databaseName = sqliteDatabaseName(args.db, context.cwd);
  if (sqlite && databaseName && options.execution.streamResults) {
    return { kind: 'sqlite', args, query, databaseName, sqlite };
  }
  const externalBackend = externalSqlBackendName(args.db);
  if (
    args.db &&
    externalBackend &&
    options.execution.streamResults &&
    isExternalQueryStreamable(externalBackend, query)
  ) {
    return {
      kind: 'external',
      args,
      events: streamExternalSqlQuery(args.db, query, options.engine, options.execution),
    };
  }
  return { kind: 'buffered', result: executeSql2csv(args, options, query, context.cwd) };
};

async function* sql2csvStreamOutput(
  preparation: Promise<Sql2csvStreamPreparation>,
): AsyncIterable<string> {
  const prepared = await preparation;
  if (prepared.kind === 'buffered') {
    const result = await prepared.result;
    if (result.stdout) yield result.stdout;
    return;
  }

  if (prepared.kind === 'external') {
    let outputIndex = 0;
    for await (const event of prepared.events) {
      if (event.kind === 'headers') {
        if (!prepared.args.noHeaderRow) {
          yield stringifySql2csvRows([
            withSql2csvLineNumber(event.headers, prepared.args.linenumbers, outputIndex),
          ]);
          outputIndex += 1;
        }
        continue;
      }
      const cells = event.row.map(externalSqlCellToSqlCell);
      yield stringifySql2csvRows([
        withSql2csvLineNumber(cells, prepared.args.linenumbers, outputIndex),
      ]);
      outputIndex += 1;
    }
    return;
  }

  const { args, query, databaseName, sqlite } = prepared;
  const database = new sqlite.DatabaseSync(databaseName);
  let preparedQuery: ReturnType<typeof prepareSqliteQuery> | undefined;
  try {
    preparedQuery = prepareSqliteQuery(database, query, { stream: true });
    const { columns } = preparedQuery;
    if (columns.length === 0) {
      return;
    }
    const headers = columns.map((column) => column.name);
    let outputIndex = 0;
    if (!args.noHeaderRow) {
      yield stringifySql2csvRows([withSql2csvLineNumber(headers, args.linenumbers, outputIndex)]);
      outputIndex += 1;
    }
    for (const values of preparedQuery.rows) {
      const cells = values.map((value, column) => sqliteCellToSqlCell(value, columns[column]));
      yield stringifySql2csvRows([withSql2csvLineNumber(cells, args.linenumbers, outputIndex)]);
      outputIndex += 1;
    }
  } catch (error) {
    throw new CliError(sqliteOperationalErrorMessage(error, query), 1);
  } finally {
    preparedQuery?.close();
    database.close();
  }
}
