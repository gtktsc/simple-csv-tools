import { basename } from 'node:path';

import { sqlReservedIdentifiers } from '@adapters/sql/reserved-identifiers';
import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import { commonInferenceOptions, commonNullOptions } from '@cli/options';
import { type CliResult } from '@cli/run';
import type { SqlColumnType } from '@csv-types/csvsql';
import { isNullLike } from '@helpers/nulls';
import {
  canonicalTypedDecimalText,
  normalizeTypedNumberText,
  parseTypedBoolean,
} from '@services/inference/typed';
import { inferTypedLikeValue } from '@services/inference/value-inference';

/**
 * Rejects incompatible SQL generation, insertion, and execution options.
 *
 * @param {CsvsqlArgs} args - Parsed csvsql options.
 * @returns {CliResult | undefined} Usage failure, or undefined when compatible.
 */
export const validateCsvsqlArgs = (args: CsvsqlArgs): CliResult | undefined => {
  const message = csvsqlValidationRules.find(({ invalid }) => invalid(args))?.message;
  return message ? csvsqlArgError(message) : undefined;
};

const csvsqlValidationRules: ReadonlyArray<{
  invalid: (args: CsvsqlArgs) => boolean;
  message: string;
}> = [
  {
    invalid: (args) => Boolean(args.dialect && (args.db || args.query)),
    message: 'The --dialect option is only valid when neither --db nor --query are specified.',
  },
  {
    invalid: (args) => Boolean(args.noCreate && !args.insert),
    message: 'The --no-create option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.createIfNotExists && !args.insert),
    message: 'The --create-if-not-exists option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.overwrite && !args.insert),
    message: 'The --overwrite option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.overwrite && args.noCreate),
    message: 'The --overwrite option is only valid if --no-create is not specified.',
  },
  {
    invalid: (args) => Boolean(args.beforeInsert && !args.insert),
    message: 'The --before-insert option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.afterInsert && !args.insert),
    message: 'The --after-insert option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.chunkSize && !args.insert),
    message: 'The --chunk-size option is only valid if --insert is also specified.',
  },
  {
    invalid: (args) => Boolean(args.noCreate && args.createIfNotExists),
    message: 'The --no-create and --create-if-not-exists options are mutually exclusive.',
  },
];

/**
 * Builds an argparse-compatible csvsql usage failure.
 *
 * @param {string} message - Specific option validation failure.
 * @returns {CliResult} Usage text with exit code two.
 */
export const csvsqlArgError = (message: string): CliResult => {
  return {
    exitCode: 2,
    stdout: '',
    stderr: `${csvsqlUsage()}\ncsvsql: error: ${message}\n`,
  };
};

const csvsqlUsage = (): string => {
  return `usage: csvsql [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
              [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-L LOCALE]
              [-S] [--blanks] [--null-value NULL_VALUES [NULL_VALUES ...]]
              [--date-format DATE_FORMAT] [--datetime-format DATETIME_FORMAT]
              [--no-leading-zeroes] [-H] [-K SKIP_LINES] [-v] [-l] [--add-bom]
              [--zero] [-V] [-i {mssql,mysql,oracle,postgresql,sqlite}]
              [--db CONNECTION_STRING]
              [--engine-option ENGINE_OPTION ENGINE_OPTION] [--query QUERIES]
              [--insert] [--prefix PREFIX] [--before-insert BEFORE_INSERT]
              [--after-insert AFTER_INSERT] [--sql-delimiter SQL_DELIMITER]
              [--tables TABLE_NAMES] [--no-constraints]
              [--unique-constraint UNIQUE_CONSTRAINT] [--no-create]
              [--create-if-not-exists] [--overwrite] [--db-schema DB_SCHEMA]
              [-y SNIFF_LIMIT] [-I] [--chunk-size CHUNK_SIZE]
              [--min-col-len MIN_COL_LEN]
              [--col-len-multiplier COL_LEN_MULTIPLIER]
              [FILE ...]`;
};

/**
 * Formats the dedicated error for insertion without an execution target.
 *
 * @returns {string} Usage text and validation message.
 */
export const csvsqlInsertWithoutDbError = (): string => {
  return `${csvsqlUsage()}
csvsql: error: The --insert option is only valid when either --db or --query is specified.`;
};

/**
 * Derives a portable SQL table name from an input path.
 *
 * @param {string | undefined} path - Source filename or stdin sentinel.
 * @returns {string} Extension-free identifier with unsafe characters replaced.
 */
export const defaultTableName = (path: string | undefined): string => {
  if (!path || path === '-') {
    return 'stdin';
  }
  return basename(path)
    .replace(/\.[^.]+$/, '')
    .replace(/[^A-Za-z0-9_]/g, '_');
};

/**
 * Generates a dialect-aware CREATE TABLE statement from inferred column contracts.
 *
 * Applies inferred nullability, schema decimal scales, dialect quoting, and uniqueness options.
 *
 * @param {string} name - Logical table name.
 * @param {readonly string[]} headers - Column names in source order.
 * @param {readonly string[][]} rows - Values used for sizing and nullability.
 * @param {CsvsqlArgs} args - Dialect and constraint options.
 * @param {readonly SqlColumnType[]} columnTypes - Resolved SQL type per column.
 * @param {ReadonlyMap<number, number>} decimalScales - Schema-defined decimal scales by index.
 * @returns {string} Complete CREATE TABLE statement.
 */
export const createTableStatement = (
  name: string,
  headers: readonly string[],
  rows: readonly string[][],
  args: CsvsqlArgs,
  columnTypes: readonly SqlColumnType[],
  decimalScales: ReadonlyMap<number, number> = new Map(),
): string => {
  validateUniqueConstraintColumns(name, headers, args);
  validateDialectCompileConstraints(name, headers, columnTypes, args);
  const columns = headers.map((header, index) => {
    const values = rows.flatMap((row) => (index in row ? [row[index]] : []));
    const hasMissing = rows.some((row) => !(index in row));
    const columnType = columnTypes[index];
    const notNull =
      !args.noConstraints &&
      columnType !== 'datetime' &&
      !hasMissing &&
      values.every((value) => !isNullLike(value, commonNullOptions(args)));
    const nullability = notNull
      ? ' NOT NULL'
      : mysqlTimestampNullability(columnType, args) || mssqlNullability(args);
    return `\t${quoteIdent(header, args)} ${sqlType(columnType, args, values, decimalScales.get(index))}${nullability}`;
  });
  if (args.uniqueConstraint) {
    columns.push(
      `\tUNIQUE (${args.uniqueConstraint
        .split(',')
        .map((column) => quoteIdent(column, args))
        .join(', ')})`,
    );
  }

  return `CREATE TABLE ${args.createIfNotExists ? 'IF NOT EXISTS ' : ''}${qualifiedTableName(name, args)} (\n${columns.join(', \n')}\n);`;
};

const validateUniqueConstraintColumns = (
  name: string,
  headers: readonly string[],
  args: CsvsqlArgs,
): void => {
  if (!args.uniqueConstraint) {
    return;
  }

  for (const column of args.uniqueConstraint.split(',')) {
    if (!headers.includes(column)) {
      throw new Error(
        `ConstraintColumnNotFoundError: Can't create UniqueConstraint on table '${name}': no column named '${column}' is present.`,
      );
    }
  }
};

const validateDialectCompileConstraints = (
  name: string,
  headers: readonly string[],
  columnTypes: readonly SqlColumnType[],
  args: CsvsqlArgs,
): void => {
  if (args.dialect !== 'mysql' || !args.noConstraints) {
    return;
  }

  const textColumnIndex = columnTypes.findIndex((type) => type === 'text');
  if (textColumnIndex !== -1) {
    throw new Error(
      `CompileError: (in table '${name}', column '${headers[textColumnIndex]}'): VARCHAR requires a length on dialect mysql`,
    );
  }
};

const mysqlTimestampNullability = (columnType: SqlColumnType, args: CsvsqlArgs): string => {
  return args.dialect === 'mysql' && columnType === 'datetime' ? ' NULL' : '';
};

const mssqlNullability = (args: CsvsqlArgs): string => {
  return args.dialect === 'mssql' ? ' NULL' : '';
};

/**
 * Quotes a table name and optionally qualifies it with a database schema.
 *
 * @param {string} name - Unqualified logical table name.
 * @param {CsvsqlArgs} args - Dialect and schema options.
 * @returns {string} Safe qualified identifier.
 */
export const qualifiedTableName = (name: string, args: CsvsqlArgs): string => {
  return args.dbSchema
    ? `${quoteIdent(args.dbSchema, args)}.${quoteIdent(name, args)}`
    : quoteIdent(name, args);
};

/**
 * Quotes SQL identifiers only when required by spelling, reservation, or dialect.
 *
 * @param {string} value - Raw identifier.
 * @param {Pick<CsvsqlArgs, 'dialect'>} args - Optional target dialect.
 * @returns {string} Dialect-safe identifier.
 */
export const quoteIdent = (value: string, args?: Pick<CsvsqlArgs, 'dialect'>): string => {
  if (
    /^[A-Za-z_][A-Za-z0-9_]*$/.test(value) &&
    value === value.toLowerCase() &&
    !isReservedIdentifier(value, args)
  ) {
    return value;
  }
  if (args?.dialect === 'mysql') {
    return `\`${value.replaceAll('`', '``')}\``;
  }
  if (args?.dialect === 'mssql') {
    return `[${value.replaceAll(']', ']]')}]`;
  }
  return `"${value.replaceAll('"', '""')}"`;
};

const isReservedIdentifier = (value: string, args?: Pick<CsvsqlArgs, 'dialect'>): boolean => {
  return reservedIdentifiers(args?.dialect).has(value.toLowerCase());
};

const reservedIdentifiers = (dialect: string | undefined): ReadonlySet<string> => {
  return sqlReservedIdentifiers(dialect);
};

const sqlType = (
  type: SqlColumnType,
  args: CsvsqlArgs,
  values: readonly string[],
  decimalSchemaScale?: number,
): string => {
  if (type === 'integer') return args.dialect === 'sqlite' ? 'INTEGER' : 'BIGINT';
  if (type === 'decimal')
    return args.dialect === 'sqlite' ? 'TEXT' : `DECIMAL(38, ${decimalSchemaScale ?? 0})`;
  if (type === 'number') return sqlNumberType(args, values);
  if (type === 'boolean') return sqlBooleanType(args);
  if (type === 'date') return 'DATE';
  if (type === 'timedelta') return sqlTimedeltaType(args);
  if (type === 'datetime') return sqlDatetimeType(args);
  return sqlTextType(args, values);
};

const sqlNumberType = (args: CsvsqlArgs, values: readonly string[]): string => {
  if (args.dialect === 'sqlite') return 'FLOAT';
  const sized = args.dialect === 'mysql' || args.dialect === 'mssql' || args.dialect === 'oracle';
  if (args.noConstraints && sized) return 'DECIMAL';
  return sized ? `DECIMAL(38, ${maxDecimalScale(values, args)})` : 'DECIMAL';
};

const sqlBooleanType = (args: CsvsqlArgs): string => {
  if (args.dialect === 'mysql') return 'BOOL';
  return args.dialect === 'mssql' ? 'BIT' : 'BOOLEAN';
};

const sqlTimedeltaType = (args: CsvsqlArgs): string => {
  if (args.dialect === 'postgresql') return 'INTERVAL';
  return args.dialect === 'oracle' ? 'INTERVAL DAY TO SECOND' : 'DATETIME';
};

const sqlDatetimeType = (args: CsvsqlArgs): string => {
  if (args.dialect === 'mssql') return 'DATETIME';
  return args.dialect === 'postgresql' ? 'TIMESTAMP WITHOUT TIME ZONE' : 'TIMESTAMP';
};

const sqlTextType = (args: CsvsqlArgs, values: readonly string[]): string => {
  if (args.dialect === 'mysql') {
    const multiplier = args.db ? args.colLenMultiplier : 1;
    const minimum = args.db ? args.minColLen : 1;
    const length = Math.max(minimum, ...values.map((value) => value.length * multiplier));
    return length > 21_844 ? 'TEXT' : `VARCHAR(${length})`;
  }
  return args.dialect === 'mssql' ? 'VARCHAR(max)' : 'VARCHAR';
};

const maxDecimalScale = (values: readonly string[], args: CsvsqlArgs): number => {
  return Math.max(0, ...values.map((value) => decimalScale(value, args)));
};

const decimalScale = (value: string, args: CsvsqlArgs): number => {
  if (isNullLike(value, commonNullOptions(args))) {
    return 0;
  }

  const normalized =
    canonicalTypedDecimalText(value, args.locale) ?? normalizeSqlNumberText(value, args.locale);
  const match = /^[+-]?((?:\d+|\d*\.\d+))(?:[eE]([+-]?\d+))?$/.exec(normalized) as RegExpExecArray;

  const mantissa = match[1];
  const exponent = Number(match[2] ?? '0');
  const fractional = (mantissa.split('.')[1] ?? '').replace(/0+$/, '');
  return Math.max(0, fractional.length - exponent);
};

const normalizeSqlNumberText = (value: string, locale: string | undefined): string => {
  return normalizeTypedNumberText(value, locale);
};

/**
 * Converts one CSV cell to a dialect-aware SQL literal.
 *
 * Missing and configured null values become NULL; text remains safely escaped.
 *
 * @param {string} value - Source cell text.
 * @param {CsvsqlArgs} args - Dialect, locale, and null options.
 * @param {SqlColumnType} columnType - Resolved SQL column category.
 * @param {boolean} missing - Whether the physical row omitted the cell.
 * @returns {string} SQL literal text.
 */
export const sqlValue = (
  value: string,
  args: CsvsqlArgs,
  columnType: SqlColumnType,
  missing = false,
): string => {
  if (missing) {
    return 'NULL';
  }

  const nullOptions = commonNullOptions(args);
  const booleanValue = columnType === 'boolean' ? parseTypedBoolean(value, nullOptions) : undefined;
  if (booleanValue === null) {
    return 'NULL';
  }
  const inferred = inferTypedLikeValue(value, commonInferenceOptions(args));
  if (inferred === null) {
    return 'NULL';
  }
  if (columnType === 'text') {
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (columnType === 'boolean') {
    return sqlBooleanValue(Boolean(booleanValue), args);
  }
  if (columnType === 'integer') {
    return value;
  }
  if (columnType === 'decimal') {
    return args.dialect === 'sqlite' ? `'${value.replaceAll("'", "''")}'` : value;
  }
  if (typeof inferred === 'number') {
    return normalizeSqlNumberText(value, args.locale);
  }
  const oracle = oracleSqlValue(value, columnType, args);
  if (oracle !== undefined) return oracle;
  return `'${String(inferred).replaceAll("'", "''")}'`;
};

const sqlBooleanValue = (value: boolean, args: CsvsqlArgs): string =>
  args.dialect === 'mssql' ? (value ? '1' : '0') : value ? 'TRUE' : 'FALSE';

const oracleSqlValue = (
  value: string,
  type: SqlColumnType,
  args: CsvsqlArgs,
): string | undefined => {
  if (args.dialect !== 'oracle') return undefined;
  if (type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return `DATE '${value}'`;
  if (type === 'datetime' && /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}$/.test(value))
    return `TIMESTAMP '${value.replace('T', ' ')}'`;
  return undefined;
};

/**
 * Builds the INSERT verb with any user-supplied dialect prefix tokens.
 *
 * @param {CsvsqlArgs} args - Parsed prefix option.
 * @returns {string} INSERT clause prefix.
 */
export const insertVerb = (args: CsvsqlArgs): string => {
  return ['INSERT', ...(args.prefix ?? [])].join(' ');
};
