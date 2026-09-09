import { externalSqlCellText } from '@adapters/sql/backends';
import {
  loadNodeSqlite,
  prepareSqliteQuery,
  type SqliteCell,
  type SqliteColumnInfo,
  sqliteDatabaseName,
  sqliteOperationalErrorMessage,
} from '@adapters/sql/sqlite';
import {
  bytesLiteral,
  SQL_NULL_CELL,
  stringifySql2csvRows,
  withSql2csvLineNumbers,
} from '@cli/commands/sql2csv/values';
import { CliError } from '@cli/errors';
import type { CliResult } from '@cli/run';
import type { Sql2csvArgs, SqlCell } from '@csv-types/sql2csv';
import { formatNumericFloat } from '@services/inference/number-format';

/**
 * Executes a query through native SQLite when the runtime and database are available.
 *
 * @param {string} query - SQL statement to execute.
 * @param {Sql2csvArgs} args - Database and output options.
 * @param {string} cwd - Base directory for relative database paths.
 * @returns {Promise<CliResult | undefined>} Query result, or undefined for another backend.
 */
export const executeSqliteQuery = async (
  query: string,
  args: Sql2csvArgs,
  cwd: string,
): Promise<CliResult | undefined> => {
  const sqlite = await loadNodeSqlite();
  const databaseName = sqliteDatabaseName(args.db, cwd);
  if (!sqlite || !databaseName) {
    return undefined;
  }

  const database = new sqlite.DatabaseSync(databaseName);
  let preparedQuery: ReturnType<typeof prepareSqliteQuery> | undefined;
  try {
    preparedQuery = prepareSqliteQuery(database, query);
    const { columns } = preparedQuery;
    if (columns.length === 0) {
      return { exitCode: 0, stdout: '', stderr: '' };
    }
    const headers = columns.map((column) => column.name);
    const valueRows = [...preparedQuery.rows];
    const valueCells = valueRows.map((values) =>
      values.map((value, column) => sqliteCellToSqlCell(value, columns[column])),
    );
    const rows = withSql2csvLineNumbers(
      args.noHeaderRow ? valueCells : [headers, ...valueCells],
      args.linenumbers,
    );
    return { exitCode: 0, stdout: stringifySql2csvRows(rows), stderr: '' };
  } catch (error) {
    throw new CliError(sqliteOperationalErrorMessage(error, query), 1);
  } finally {
    preparedQuery?.close();
    database.close();
  }
};

/**
 * Converts a native SQLite value to serialized cell text or a null sentinel.
 *
 * @param {SqliteCell} value - Native result value.
 * @param {SqliteColumnInfo} column - Optional declared-type metadata.
 * @returns {SqlCell} Serializable value or explicit SQL-null sentinel.
 */
export const sqliteCellToSqlCell = (value: SqliteCell, column?: SqliteColumnInfo): SqlCell => {
  if (value === null) {
    return SQL_NULL_CELL;
  }
  if (value instanceof Uint8Array) {
    return bytesLiteral(value);
  }
  if (typeof value === 'bigint') {
    return /^(?:DECIMAL|NUMERIC|FLOAT|REAL|DOUBLE)(?:\b|\()/i.test(column?.type ?? '')
      ? `${value}.0`
      : String(value);
  }
  if (typeof value === 'number') {
    return formatNumericFloat(value);
  }
  return externalSqlCellText(value);
};
