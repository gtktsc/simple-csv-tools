import { resolve } from 'node:path';

import { CliError } from '@cli/errors';
import {
  type AtomicOutputWriter,
  createAtomicOutputWriter,
  prepareAtomicOutputTarget,
} from '@cli/output';
import { type CliContext } from '@cli/run';
import { type SchemaCommandOptions } from '@cli/schema-options';
import type { RecordCounters, SchemaStackCompletion } from '@csv-types/csvstack';
import { type InputSchemaType, type SchemaIssue } from '@services/schema/input-schema';

/**
 * Detects whether the user explicitly supplied a group-column name.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {boolean} Whether a short, long, or inline group-name option exists.
 */
export const hasGroupNameOption = (argv: readonly string[]): boolean =>
  argv.some(
    (argument) =>
      argument === '-n' || argument === '--group-name' || argument.startsWith('--group-name='),
  );

/**
 * Reports values that extend beyond a source's declared headers.
 *
 * @param {readonly string[]} row - Physical source row.
 * @param {readonly string[]} headers - Physical source headers.
 * @returns {SchemaIssue[]} Record-level shape issues.
 */
export const rowShapeIssues = (
  row: readonly string[],
  headers: readonly string[],
): SchemaIssue[] =>
  row.length > headers.length
    ? [
        {
          column: '<record>',
          value: row.slice(headers.length).join(','),
          code: 'extra_columns',
          message: 'record contains fields outside the source header',
        },
      ]
    : [];

/**
 * Prepares the atomic NDJSON reject target for collect mode.
 *
 * Reject and primary output paths must remain distinct.
 *
 * @param {SchemaCommandOptions} options - Invalid-record and reject-path options.
 * @param {CliContext} context - Working directory and output safety policy.
 * @returns {Promise<AtomicOutputWriter | undefined>} Writer for collect mode, otherwise undefined.
 */
export const prepareRejectWriter = async (
  options: SchemaCommandOptions,
  context: CliContext,
): Promise<AtomicOutputWriter | undefined> => {
  if (options.onInvalid !== 'collect' || !options.rejects) return undefined;
  const target = await prepareAtomicOutputTarget(options.rejects, {
    cwd: context.cwd,
    force: context.outputOptions?.force ?? false,
    mkdir: context.outputOptions?.mkdir ?? false,
  });
  const mainOutput = context.outputOptions?.output;
  if (mainOutput && mainOutput !== '-' && resolve(context.cwd, mainOutput) === target.path) {
    throw new CliError('--rejects path must differ from --output');
  }
  return createAtomicOutputWriter(target);
};

/**
 * Narrows inferred categories to schema-supported primitive types.
 *
 * @param {string | undefined} type - Inference result.
 * @returns {InputSchemaType} Supported category, defaulting to text.
 */
export const inferredSchemaType = (type: string | undefined): InputSchemaType =>
  type === 'boolean' || type === 'number' || type === 'date' || type === 'datetime' ? type : 'text';

/**
 * Resolves schema-stack status from rejection counts and invalid-record policy.
 *
 * @param {SchemaCommandOptions} options - Policy controlling tolerated invalid rows.
 * @param {RecordCounters} counters - Final read, accepted, and rejected counts.
 * @returns {number} Zero or the dedicated invalid-data exit code.
 */
export const invalidExitCode = (options: SchemaCommandOptions, counters: RecordCounters): number =>
  counters.rejected > 0 && !options.allowInvalid ? 3 : 0;

/**
 * Formats a source-qualified validation failure for fail-fast mode.
 *
 * @param {string | undefined} path - Source filename or stdin sentinel.
 * @param {number} line - One-based source record line.
 * @param {readonly SchemaIssue[]} issues - Validation failures for the record.
 * @returns {string} Human-readable diagnostic.
 */
export const invalidRecordMessage = (
  path: string | undefined,
  line: number,
  issues: readonly SchemaIssue[],
): string =>
  `${path ?? '<stdin>'}:${line}: invalid record: ${issues.map((issue) => `${issue.column}: ${issue.message}`).join('; ')}`;

/**
 * Emits any fatal error followed by deterministic record counters.
 *
 * @param {Promise<SchemaStackCompletion>} completion - Final schema-stack outcome.
 * @returns {AsyncIterable<string>} Ordered diagnostic lines.
 */
export async function* schemaStackErrors(
  completion: Promise<SchemaStackCompletion>,
): AsyncIterable<string> {
  const result = await completion;
  if (result.error) yield `${result.error}\n`;
  yield `records: read=${result.counters.read} accepted=${result.counters.accepted} rejected=${result.counters.rejected}\n`;
}

/**
 * Creates an externally resolvable promise for coordinating stream channels.
 *
 * @returns {{ promise: Promise<T>; resolve: (value: T) => void }} Promise and single resolver.
 */
export const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolvePromise!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });
  return { promise, resolve: resolvePromise };
};

/**
 * Enforces a required manifest option after staged argument parsing.
 *
 * @param {string | undefined} value - Parsed option value.
 * @param {string} option - Option name used in errors.
 * @returns {string} Present value.
 */
export const requiredStackManifestValue = (value: string | undefined, option: string): string => {
  if (value === undefined) throw new CliError(`${option} is required`);
  return value;
};
