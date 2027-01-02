import type { CliCommand } from '@csv-types/examples';

const CLI_COMMAND_NAMES = {
  csvclean: 'simple-csv-clean',
  csvcut: 'simple-csv-cut',
  csvdedupe: 'simple-csv-dedupe',
  csvdiff: 'simple-csv-diff',
  csvformat: 'simple-csv-format',
  csvgrep: 'simple-csv-grep',
  csvjoin: 'simple-csv-join',
  csvjson: 'simple-csv-json',
  csvjs: 'simple-csv-js',
  csvlook: 'simple-csv-look',
  csvsort: 'simple-csv-sort',
  csvsql: 'simple-csv-sql',
  csvstack: 'simple-csv-stack',
  csvstat: 'simple-csv-stat',
  in2csv: 'simple-csv-in2csv',
  sql2csv: 'simple-csv-sql2csv',
} as const satisfies Readonly<Record<string, CliCommand>>;

/** Complete ordered list of package executables. */
export const CLI_COMMANDS = Object.values(CLI_COMMAND_NAMES);

const CLI_COMMAND_SLUGS = new Map<CliCommand, string>(
  Object.entries(CLI_COMMAND_NAMES).map(([slug, name]) => [name, slug]),
);

/**
 * Normalize an internal command slug or executable name to its public CLI name.
 *
 * @param {string} command - Internal slug or already-public executable name.
 * @returns {string} Canonical package executable name.
 */
export const cliCommandName = (command: string): string => {
  return CLI_COMMAND_NAMES[command as keyof typeof CLI_COMMAND_NAMES] ?? command;
};

/**
 * Resolve a public CLI name to its stable internal entry-point slug.
 *
 * @param {CliCommand} command - Public package executable name.
 * @returns {string} Internal source and build entry-point slug.
 */
export const cliCommandSlug = (command: CliCommand): string => {
  const slug = CLI_COMMAND_SLUGS.get(command);
  if (slug === undefined) throw new Error(`Unknown CLI command: ${command}`);
  return slug;
};
