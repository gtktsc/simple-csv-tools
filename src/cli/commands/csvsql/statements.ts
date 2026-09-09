import { qualifiedTableName } from '@cli/commands/csvsql/generation';
import type { CsvsqlArgs } from '@cli/commands/csvsql-args';

/**
 * Wraps generated statements with overwrite and user-supplied database hooks.
 *
 * @param {readonly string[]} statements - Generated create and insert statements.
 * @param {readonly string[]} tableNames - Tables eligible for overwrite removal.
 * @param {CsvsqlArgs} args - Overwrite, hook, and dialect options.
 * @returns {string[]} Database statements in execution order.
 */
export const databaseStatements = (
  statements: readonly string[],
  tableNames: readonly string[],
  args: CsvsqlArgs,
): string[] => {
  const sql: string[] = [];
  if (args.overwrite) {
    for (const tableName of tableNames) {
      sql.push(`DROP TABLE IF EXISTS ${qualifiedTableName(tableName, args)};`);
    }
  }
  if (args.beforeInsert) sql.push(...splitSqlHook(args.beforeInsert, args));
  sql.push(...statements);
  if (args.afterInsert) sql.push(...splitSqlHook(args.afterInsert, args));
  return sql;
};

/**
 * Splits a before- or after-insert hook using the configured SQL delimiter.
 *
 * @param {string} sql - Hook text.
 * @param {CsvsqlArgs} args - Delimiter configuration.
 * @returns {string[]} Hook fragments in source order.
 */
export const splitSqlHook = (sql: string, args: CsvsqlArgs): string[] => {
  return sql.split(args.sqlDelimiter);
};
