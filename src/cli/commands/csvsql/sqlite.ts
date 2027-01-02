import {
  loadNodeSqlite,
  prepareSqliteQuery,
  type SqliteCell,
  type SqliteColumnInfo,
  sqliteDatabaseName,
  sqliteOperationalErrorMessage,
} from '@adapters/sql/sqlite';
import { qualifiedTableName, quoteIdent } from '@cli/commands/csvsql/generation';
import { readCsvsqlQueries } from '@cli/commands/csvsql/query';
import { databaseStatements, splitSqlHook } from '@cli/commands/csvsql/statements';
import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import { CliError } from '@cli/errors';
import { commonInferenceOptions, commonNullOptions } from '@cli/options';
import { type CliResult } from '@cli/run';
import { columnOptions } from '@cli/text-columns';
import type { QueryTable, SqlColumnType } from '@csv-types/csvsql';
import { isNullLike } from '@helpers/nulls';
import { formatNumericFloat } from '@services/inference/number-format';
import { parseTypedBoolean, parseTypedNumber } from '@services/inference/typed';
import { stringifyCsv, valueAt } from '@services/parsing/csv';
import { decimalRound, decimalSum } from '@services/schema/decimal';

type SqliteBindValue = string | number | bigint | null;

type SqliteStatementCompat = {
  all(): unknown[];
  columns(): unknown[];
  run(...values: SqliteBindValue[]): unknown;
  setReadBigInts(enabled: boolean): void;
  setReturnArrays(enabled: boolean): void;
};

type SqliteDatabaseCompat = {
  close(): void;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatementCompat;
  aggregate(
    name: string,
    options: {
      start: string | null;
      useBigIntArguments: boolean;
      step: (accumulator: string | null, value: string | bigint | number | null) => string | null;
    },
  ): void;
  function(
    name: string,
    options: { deterministic: boolean; useBigIntArguments: boolean },
    callback: (value: string | bigint | number, scale: bigint) => string,
  ): void;
};

/**
 * Executes local csvsql queries in an in-memory native SQLite database when available.
 *
 * @param {QueryTable[]} tables - Materialized source tables.
 * @param {CsvsqlArgs} args - Query and output options.
 * @param {string} cwd - Base directory for query-file lookup.
 * @returns {Promise<string | undefined>} CSV result, or undefined when SQLite cannot run it.
 */
export const executeCsvsqlQueriesWithSqlite = async (
  tables: QueryTable[],
  args: CsvsqlArgs,
  cwd: string,
): Promise<string | undefined> => {
  const sqlite = await loadNodeSqlite();
  if (!sqlite) {
    return undefined;
  }

  const queries = readCsvsqlQueries(args, cwd);
  const lastQuery = queries.at(-1);
  if (!lastQuery) {
    return undefined;
  }

  const database = new sqlite.DatabaseSync(':memory:') as SqliteDatabaseCompat;
  registerDecimalSqliteFunctions(database);
  const columnTypes = new Map<string, SqlColumnType>();
  let activeQuery = lastQuery;
  try {
    for (const queryTable of tables) {
      createSqliteQueryTable(database, queryTable, args, columnTypes);
    }
    for (const query of queries.slice(0, -1)) {
      activeQuery = query;
      database.exec(sqliteCompatQuery(query));
    }

    activeQuery = lastQuery;
    const preparedQuery = prepareSqliteQuery(database, sqliteCompatQuery(lastQuery));
    try {
      const { columns } = preparedQuery;
      const valueRows = [...preparedQuery.rows];
      if (columns.length === 0) {
        return '';
      }
      const rows = valueRows.map((row) =>
        row.map((value, index) => formatSqliteQueryCell(value, columns[index], columnTypes)),
      );
      return `${args.addBom ? '\uFEFF' : ''}${stringifyCsv([columns.map((column) => column.name), ...rows])}`;
    } finally {
      preparedQuery.close();
    }
  } catch (error) {
    throw new CliError(sqliteOperationalErrorMessage(error, activeQuery), 1);
  } finally {
    database.close();
  }
};

const createSqliteQueryTable = (
  database: SqliteDatabaseCompat,
  queryTable: QueryTable,
  args: CsvsqlArgs,
  columnTypes: Map<string, SqlColumnType>,
): void => {
  const columns = queryTable.table.headers.map((header, index) => {
    const columnType = queryTable.columnTypes[index];
    columnTypes.set(sqliteColumnKey(queryTable.name, header), columnType);
    return `${quoteIdent(header)} ${sqliteQueryType(columnType)}`;
  });
  database.exec(`CREATE TABLE ${quoteIdent(queryTable.name)} (${columns.join(', ')});`);

  const placeholders = queryTable.table.headers.map(() => '?').join(', ');
  const insert = database.prepare(
    `INSERT INTO ${quoteIdent(queryTable.name)} (${queryTable.table.headers.map((header) => quoteIdent(header)).join(', ')}) VALUES (${placeholders});`,
  );
  for (const row of queryTable.table.rows) {
    const values = queryTable.table.headers.map((_, index) =>
      sqliteBindValue(
        valueAt(row, index),
        queryTable.columnTypes[index],
        columnOptions(args, queryTable.textColumns, index),
        !(index in row),
      ),
    );
    insert.run(...values);
  }
};

const sqliteQueryType = (type: SqlColumnType): string => {
  if (type === 'boolean') {
    return 'INTEGER';
  }
  if (type === 'integer') {
    return 'INTEGER';
  }
  if (type === 'number') {
    return 'REAL';
  }
  return 'TEXT';
};

const registerDecimalSqliteFunctions = (database: SqliteDatabaseCompat): void => {
  database.aggregate('DECIMAL_SUM', {
    start: null,
    useBigIntArguments: true,
    step: (accumulator, value) => decimalSum([accumulator, value]),
  });
  database.function(
    'DECIMAL_ROUND',
    { deterministic: true, useBigIntArguments: true },
    (value, scale) => decimalRound(value, Number(scale)),
  );
};

const sqliteBindValue = (
  value: string,
  type: SqlColumnType,
  args: CsvsqlArgs,
  missing = false,
): SqliteBindValue => {
  if (missing) {
    return null;
  }

  const nullOptions = commonNullOptions(args);
  const booleanValue = type === 'boolean' ? parseTypedBoolean(value, nullOptions) : undefined;
  if (isNullLike(value, nullOptions) || booleanValue === null) {
    return null;
  }
  if (type === 'boolean') {
    return booleanValue ? 1 : 0;
  }
  if (type === 'integer') {
    return BigInt(value);
  }
  if (type === 'decimal') {
    return value;
  }
  if (type === 'number') {
    const numberValue = parseTypedNumber(value, commonInferenceOptions(args)) ?? Number(value);
    return Number.isFinite(numberValue) ? numberValue : null;
  }
  if (type === 'datetime') {
    return value.replace('T', ' ');
  }
  return value;
};

const formatSqliteQueryCell = (
  value: SqliteCell,
  column: SqliteColumnInfo | undefined,
  columnTypes: Map<string, SqlColumnType>,
): string => {
  if (value === null) {
    return '';
  }
  const raw = value instanceof Uint8Array ? Buffer.from(value).toString('utf8') : String(value);
  const columnType =
    column?.table && column.column
      ? columnTypes.get(sqliteColumnKey(column.table, column.column))
      : undefined;
  if (
    columnType === 'number' ||
    /^(?:DECIMAL|NUMERIC|FLOAT|REAL|DOUBLE)(?:\b|\()/i.test(column?.type ?? '')
  ) {
    if (typeof value === 'number') {
      return formatNumericFloat(value);
    }
    if (typeof value === 'bigint') {
      return `${value}.0`;
    }
  }
  return raw;
};

const sqliteColumnKey = (table: string, column: string): string => {
  return `${table}\0${column}`;
};

const sqliteCompatQuery = (query: string): string => {
  return query.replace(
    /\b(like)\s+"((?:[^"]|"")*)"/gi,
    (_match, operator: string, value: string) =>
      `${operator} '${value.replaceAll('""', '"').replaceAll("'", "''")}'`,
  );
};

/**
 * Executes generated insertion statements transactionally against a SQLite database.
 *
 * Failures roll back the transaction before surfacing the active-statement diagnostic.
 *
 * @param {readonly string[]} statements - Generated create and insert statements.
 * @param {readonly string[]} tableNames - Tables eligible for overwrite removal.
 * @param {CsvsqlArgs} args - Database, hook, and dialect options.
 * @param {string} cwd - Base directory for relative database paths.
 * @returns {Promise<CliResult | undefined>} Success result, or undefined for another backend.
 */
export const executeCsvsqlInsertWithSqlite = async (
  statements: readonly string[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
  cwd: string,
): Promise<CliResult | undefined> => {
  const sqlite = await loadNodeSqlite();
  const databaseName = sqliteDatabaseName(args.db, cwd);
  if (!sqlite || !databaseName) {
    return undefined;
  }

  const database = new sqlite.DatabaseSync(databaseName) as SqliteDatabaseCompat;
  registerDecimalSqliteFunctions(database);
  let activeSql = '';
  try {
    database.exec('BEGIN');
    if (args.overwrite) {
      for (const tableName of tableNames) {
        activeSql = `DROP TABLE IF EXISTS ${qualifiedTableName(tableName, args)};`;
        database.exec(activeSql);
      }
    }
    if (args.beforeInsert) {
      for (const query of splitSqlHook(args.beforeInsert, args)) {
        activeSql = query;
        database.exec(activeSql);
      }
    }
    for (const statement of statements) {
      activeSql = statement;
      database.exec(statement);
    }
    if (args.afterInsert) {
      for (const query of splitSqlHook(args.afterInsert, args)) {
        activeSql = query;
        database.exec(activeSql);
      }
    }
    database.exec('COMMIT');
    return { exitCode: 0, stdout: '', stderr: '' };
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors so they do not mask the initiating statement error.
    }
    throw new CliError(
      sqliteOperationalErrorMessage(error, sqliteSqlForOperationalError(activeSql)),
      1,
    );
  } finally {
    database.close();
  }
};

/**
 * Imports tables and runs queries in one transactional SQLite workflow.
 *
 * Only the final row-producing query is serialized; failures roll back all changes.
 *
 * @param {readonly string[]} statements - Generated create and insert statements.
 * @param {readonly string[]} tableNames - Tables eligible for overwrite removal.
 * @param {CsvsqlArgs} args - Database, hook, query, and output options.
 * @param {string} cwd - Base directory for database and query files.
 * @returns {Promise<CliResult | undefined>} Final query result, or undefined for another backend.
 */
export const executeCsvsqlWithSqliteDb = async (
  statements: readonly string[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
  cwd: string,
): Promise<CliResult | undefined> => {
  const sqlite = await loadNodeSqlite();
  const databaseName = sqliteDatabaseName(args.db, cwd);
  if (!sqlite || !databaseName) {
    return undefined;
  }

  const database = new sqlite.DatabaseSync(databaseName) as SqliteDatabaseCompat;
  registerDecimalSqliteFunctions(database);
  const queries = readCsvsqlQueries(args, cwd);
  let activeSql = '';
  try {
    database.exec('BEGIN');
    for (const statement of databaseStatements(statements, tableNames, args)) {
      activeSql = statement;
      database.exec(statement);
    }

    let output = '';
    for (const [index, query] of queries.entries()) {
      activeSql = query;
      if (index < queries.length - 1) {
        database.exec(sqliteCompatQuery(query));
        continue;
      }
      const preparedQuery = prepareSqliteQuery(database, sqliteCompatQuery(query));
      try {
        const { columns } = preparedQuery;
        if (columns.length > 0) {
          output = stringifyCsv([
            columns.map((column) => column.name),
            ...[...preparedQuery.rows].map((row) =>
              row.map((value, column) => formatSqliteDatabaseCell(value, columns[column])),
            ),
          ]);
        }
      } finally {
        preparedQuery.close();
      }
    }
    database.exec('COMMIT');
    return {
      exitCode: 0,
      stdout: output ? `${args.addBom ? '\uFEFF' : ''}${output}` : '',
      stderr: '',
    };
  } catch (error) {
    try {
      database.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors so they do not mask the initiating statement or query error.
    }
    throw new CliError(
      sqliteOperationalErrorMessage(error, sqliteSqlForOperationalError(activeSql)),
      1,
    );
  } finally {
    database.close();
  }
};

const formatSqliteDatabaseCell = (
  value: SqliteCell,
  column: SqliteColumnInfo | undefined,
): string => {
  if (value === null) {
    return '';
  }
  if (value instanceof Uint8Array) {
    return Buffer.from(value).toString('utf8');
  }
  if (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    /^(?:DECIMAL|NUMERIC|FLOAT|REAL|DOUBLE)(?:\b|\()/i.test(column?.type ?? '')
  ) {
    return `${value}.0`;
  }
  return String(value);
};

const sqliteSqlForOperationalError = (sql: string): string => {
  if (/^CREATE TABLE\b/i.test(sql)) {
    return `\n${sql.replace(/;$/, '')}\n\n`;
  }

  return sql;
};
