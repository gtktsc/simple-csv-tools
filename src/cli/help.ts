import { cliCommandName } from '@constants/commands';
import { HELP_TEXT } from '@constants/help';
import type { CliCommand } from '@csv-types/examples';

/**
 * Returns complete help output for a supported executable.
 *
 * Runner-owned output flags and workflow extensions are inserted into the
 * generated help without changing command-specific sections.
 *
 * @param {string} command - Public executable name or alias.
 * @returns {string | undefined} Augmented help, or undefined for an unknown command.
 */
export const helpTextForCommand = (command: string): string | undefined => {
  const name = cliCommandName(command);
  const help = HELP_TEXT[name];
  if (!help) return undefined;
  const commandOptions =
    name === 'simple-csv-stack'
      ? STACK_WORKFLOW_HELP
      : name === 'simple-csv-sql'
        ? SQL_WORKFLOW_HELP
        : '';
  return augmentHelp(help, commandOptions);
};

/**
 * Returns the usage section that precedes command-line errors.
 *
 * @param {CliCommand} command - Public executable name.
 * @returns {string} Usage lines without a trailing newline.
 */
export const usageTextForCommand = (command: CliCommand): string =>
  (helpTextForCommand(command) ?? `usage: ${command}`).split('\n\n')[0];

const augmentHelp = (help: string, commandOptions: string): string => {
  const usageEnd = help.indexOf('\n\n');
  const withUsage = `${help.slice(0, usageEnd)}\n              [--output PATH] [--force] [--mkdir]${
    commandOptions ? '\n              [schema and workflow options]' : ''
  }${help.slice(usageEnd)}`;
  return withUsage.replace('options:\n', `options:\n${OUTPUT_HELP}${commandOptions}`);
};

const OUTPUT_HELP = `  --output PATH         Write stdout atomically to PATH; "-" keeps stdout.
  --force               Replace an existing output entry without following symlinks.
  --mkdir               Create missing output parent directories.
`;

const SCHEMA_WORKFLOW_HELP = `  --schema FILE         Apply a JSON column schema.
  --strict-schema       Reject columns not described by the schema.
  --infer-schema        Infer columns not described by the schema.
  --on-invalid {fail,skip,collect}
                        Choose invalid-record handling; default: fail.
  --allow-invalid       Return 0 instead of 3 after skipped or collected records.
  --rejects FILE.jsonl  Atomically write collected invalid records.
  -L, --locale LOCALE  Parse decimal separators and grouping for LOCALE.
  --blanks              Treat blank typed cells as values instead of default NULL.
  --null-value VALUE    Add an explicit NULL token; may be repeated.
  --inputs FILE         Read source paths and metadata from a UTF-8 CSV manifest.
  --path-column NAME    Manifest column containing source paths.
  --metadata NAMES      Comma-separated manifest metadata columns.
`;

const STACK_WORKFLOW_HELP = SCHEMA_WORKFLOW_HELP;

const SQL_WORKFLOW_HELP = `${SCHEMA_WORKFLOW_HELP}  --query-file FILE     Execute queries read from FILE; output the last result.
  --script FILE         Execute one complete local SQLite script.
  --result NAME=PATH    Export a named table or view; may be repeated.
  --execution-manifest FILE.json
                        Required status and hash manifest for --script.
`;
