import { MSSQL_RESERVED_IDENTIFIERS } from '@adapters/sql/reserved-mssql';
import { MYSQL_RESERVED_IDENTIFIERS } from '@adapters/sql/reserved-mysql';
import { ORACLE_RESERVED_IDENTIFIERS } from '@adapters/sql/reserved-oracle';
import { POSTGRESQL_RESERVED_IDENTIFIERS } from '@adapters/sql/reserved-postgresql';
import { SQLITE_RESERVED_IDENTIFIERS } from '@adapters/sql/reserved-sqlite';

/**
 * Selects the reserved-identifier catalog for a SQL dialect.
 *
 * Unknown or absent dialects use SQLite, matching local SQL defaults.
 *
 * @param {string | undefined} dialect - Normalized SQL dialect name.
 * @returns {ReadonlySet<string>} Uppercase reserved identifiers for quoting decisions.
 */
export const sqlReservedIdentifiers = (dialect: string | undefined): ReadonlySet<string> => {
  if (dialect === 'mysql') return MYSQL_RESERVED_IDENTIFIERS;
  if (dialect === 'postgresql') return POSTGRESQL_RESERVED_IDENTIFIERS;
  if (dialect === 'mssql') return MSSQL_RESERVED_IDENTIFIERS;
  if (dialect === 'oracle') return ORACLE_RESERVED_IDENTIFIERS;
  return SQLITE_RESERVED_IDENTIFIERS;
};
