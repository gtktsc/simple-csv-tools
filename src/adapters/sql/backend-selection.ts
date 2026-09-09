import type { ExternalSqlBackend } from '@adapters/sql/backend-types';

/**
 * Selects a supported native SQL backend from a SQLAlchemy-style connection URI.
 *
 * Optional `+driver` suffixes do not affect backend selection.
 *
 * @param {string | undefined} connectionString - Candidate database connection URI.
 * @returns {ExternalSqlBackend | undefined} Supported backend or undefined without a match.
 */
export const externalSqlBackendName = (
  connectionString: string | undefined,
): ExternalSqlBackend | undefined => {
  if (!connectionString) return undefined;
  if (/^postgres(?:ql)?(?:\+[^:]+)?:\/\//.test(connectionString)) return 'postgresql';
  if (/^mysql(?:\+[^:]+)?:\/\//.test(connectionString)) return 'mysql';
  if (/^mssql(?:\+[^:]+)?:\/\//.test(connectionString)) return 'mssql';
  if (/^oracle(?:\+[^:]+)?:\/\//.test(connectionString)) return 'oracle';
  return undefined;
};

/**
 * Removes credentials from the authority section of a connection URI.
 *
 * @param {string | undefined} connectionString - Candidate URI for diagnostic display.
 * @returns {string} URI with user information removed before path, query, and fragment.
 */
export const redactConnectionStringUserInfo = (connectionString: string | undefined): string =>
  String(connectionString).replace(/^([a-z][a-z\d+.-]*:\/\/)[^/?#]*@/i, '$1');
