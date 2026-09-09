import { parseSqlOptionPairs } from '@adapters/sql/options';
import type { SqlOptionValue } from '@csv-types/sql';

export type { SqlOptionValue } from '@csv-types/sql';
export type {
  CliChunk,
  CliContext,
  CliResult,
  CliStreamResult,
  CommandHandler,
  StreamingCommandHandler,
} from '@cli/run';
export {
  ColumnIdentifierError,
  matchColumnIdentifier,
  parseColumnIdentifiers,
} from '@services/columns';
export type { ParseColumnIdentifierOptions } from '@csv-types/columns';
export { makeDefaultHeaders } from '@helpers/default-headers';
export { RequiredHeaderError } from '@cli/errors';

/**
 * Parse flat SQL adapter option pairs into a nested typed object.
 * @param {Iterable<readonly [key: string, value: string]>} pairs Dotted option names and values.
 * @returns {Record<string, SqlOptionValue>} Parsed nested option object.
 */
export const parseList = (
  pairs: Iterable<readonly [key: string, value: string]>,
): Record<string, SqlOptionValue> => {
  const values: string[] = [];
  for (const [key, value] of pairs) values.push(key, value);
  return parseSqlOptionPairs(values);
};
