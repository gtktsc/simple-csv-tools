import { parseCommandArgs } from '@cli/commands/helpers';
import { addCommonOptions } from '@cli/options';
import { usageError } from '@cli/usage-error';
import type { CsvsqlArgs } from '@csv-types/cli';

export type { CsvsqlArgs } from '@csv-types/cli';

const SQL_DIALECTS = ['mssql', 'mysql', 'oracle', 'postgresql', 'sqlite'] as const;

/**
 * Parses legacy csvsql generation, insertion, and query options.
 *
 * @param {string[]} argv - Raw csvsql arguments.
 * @returns {Promise<CsvsqlArgs>} Validated command options.
 */
export const parseCsvsqlArgs = (argv: string[]): Promise<CsvsqlArgs> =>
  parseCommandArgs<CsvsqlArgs>('simple-csv-sql', argv, (parser) =>
    addCommonOptions(parser)
      .option('dialect', { alias: 'i', type: 'string', choices: SQL_DIALECTS })
      .option('db', { type: 'string' })
      .option('query', { type: 'string' })
      .option('tables', { type: 'string' })
      .option('insert', { type: 'boolean', default: false })
      .option('prefix', { type: 'array', nargs: 1 })
      .option('before-insert', { type: 'string' })
      .option('after-insert', { type: 'string' })
      .option('sql-delimiter', { type: 'string', default: ';' })
      .option('no-create', { type: 'boolean', default: false })
      .option('create-if-not-exists', { type: 'boolean', default: false })
      .option('overwrite', { type: 'boolean', default: false })
      .option('db-schema', { type: 'string' })
      .option('no-constraints', { type: 'boolean', default: false })
      .option('unique-constraint', { type: 'string' })
      .option('engine-option', { type: 'array', nargs: 2 })
      .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false })
      .option('chunk-size', { type: 'number' })
      .option('min-col-len', { type: 'number', default: 1 })
      .option('col-len-multiplier', { type: 'number', default: 1 }),
  );

/**
 * Rejects column-type flags in a run that takes its column types from a schema.
 *
 * @param {CsvsqlArgs} args - Parsed command options.
 * @returns {void}
 * @throws {CliError} When `--text-columns` or `--integers` is present.
 */
export const rejectColumnTyping = (args: CsvsqlArgs): void => {
  if (!args.textColumns && !args.integers) return;
  throw usageError(
    'simple-csv-sql',
    `--text-columns and --integers cannot be used with schema or --inputs options; set the column type in the --schema file.`,
  );
};
