import { externalSqlBackendName } from '@adapters/sql/backends';
import { type SupportedSqlBackend } from '@adapters/sql/options';
import { sqliteDatabaseName } from '@adapters/sql/sqlite';

/**
 * Resolves the SQL backend from a connection string or SQLite path.
 *
 * @param {string | undefined} db - Database connection option.
 * @param {string} cwd - Base directory for relative SQLite paths.
 * @returns {SupportedSqlBackend | undefined} Supported backend, or undefined when unrecognized.
 */
export const sql2csvBackend = (
  db: string | undefined,
  cwd: string,
): SupportedSqlBackend | undefined => {
  if (sqliteDatabaseName(db, cwd)) {
    return 'sqlite';
  }
  return externalSqlBackendName(db);
};

/**
 * Determines whether an external backend can stream the supplied statement safely.
 *
 * PostgreSQL streaming is limited to one row-producing statement.
 *
 * @param {SupportedSqlBackend} backend - Resolved external backend.
 * @param {string} query - SQL text to inspect.
 * @returns {boolean} Whether streaming preserves execution semantics.
 */
export const isExternalQueryStreamable = (backend: SupportedSqlBackend, query: string): boolean => {
  if (backend !== 'postgresql') {
    return true;
  }
  const sql = query.trim().replace(/;+\s*$/, '');
  return !sql.includes(';') && /^(?:select|with|values|table)\b/i.test(sql);
};
