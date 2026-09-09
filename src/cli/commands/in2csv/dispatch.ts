import { fileURLToPath } from 'node:url';

import { guessFormat } from '@adapters/convert';
import { normalizeTypedHeaders } from '@cli/commands/helpers';
import { commonInferenceOptions } from '@cli/options';
import type { In2csvArgs } from '@csv-types/in2csv';
import type { TypedOptions } from '@services/inference/typed';
import { stringifyCsv } from '@services/parsing/csv';

/** Input format names accepted by in2csv's public command contract. */
export const SUPPORTED_FORMATS = new Set([
  'csv',
  'dbf',
  'fixed',
  'geojson',
  'json',
  'ndjson',
  'xls',
  'xlsx',
]);

/**
 * Chooses an input format from explicit options, implied modes, or filename extension.
 *
 * @param {In2csvArgs} args - Parsed conversion options.
 * @param {string | undefined} inputFile - Source path or stdin sentinel.
 * @returns {string | undefined} Resolved format, or undefined when detection is impossible.
 */
export const resolveIn2csvFormat = (
  args: In2csvArgs,
  inputFile: string | undefined,
): string | undefined => {
  if (args.format !== undefined) return args.format;
  if (args.schema) return 'fixed';
  if (args.key) return 'json';
  return inputFile && inputFile !== '-' ? guessFormat(inputFile) : undefined;
};

/**
 * Splits NDJSON while retaining each physical newline for partial-output compatibility.
 *
 * @param {string} input - Complete NDJSON source text.
 * @returns {string[]} Physical lines in source order.
 */
export const ndjsonLines = (input: string): string[] => {
  const lines: string[] = [];
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    if (input[index] === '\n') {
      lines.push(input.slice(start, index + 1));
      start = index + 1;
    }
  }
  if (start < input.length) {
    lines.push(input.slice(start));
  }
  return lines;
};

/**
 * Protects the dash sheet selector from being interpreted as a positional option boundary.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {string[]} Equivalent arguments safe for yargs parsing.
 */
export const normalizeIn2csvArgv = (argv: readonly string[]): string[] => {
  const normalized: string[] = [];
  let optionsEnabled = true;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--') {
      optionsEnabled = false;
      normalized.push('--');
    } else if (optionsEnabled && argv[index] === '--write-sheets' && argv[index + 1] === '-') {
      normalized.push('--write-sheets=-');
      index += 1;
    } else {
      normalized.push(argv[index] ?? '');
    }
  }
  return normalized;
};

/**
 * Applies line numbering and BOM policy before serializing converted rows.
 *
 * @param {readonly (readonly unknown[])[]} rows - Header and data rows.
 * @param {In2csvArgs} args - Output formatting options.
 * @returns {string} Complete CSV document.
 */
export const finalizeIn2csv = (rows: readonly (readonly unknown[])[], args: In2csvArgs): string => {
  const outputRows =
    args.linenumbers && rows.length > 0
      ? [
          ['line_number', ...rows[0]],
          ...rows.slice(1).map((row, index) => [String(index + 1), ...row]),
        ]
      : rows;

  return stringifyCsv(outputRows, { addBom: args.addBom });
};

/**
 * Normalizes converted headers and preserves any duplicate-header warning.
 *
 * @param {readonly string[][]} rows - Header and data rows.
 * @param {string} cwd - Working directory embedded in warnings.
 * @returns {{ rows: string[][]; stderr: string }} Normalized rows and diagnostics.
 */
export const normalizeIn2csvHeaders = (
  rows: readonly string[][],
  cwd: string,
): { rows: string[][]; stderr: string } => {
  const [headers, ...dataRows] = rows;
  if (!headers) {
    return { rows: [], stderr: '' };
  }
  const normalized = normalizeTypedHeaders(headers, cwd);
  return {
    rows: [normalized.headers, ...dataRows],
    stderr: normalized.stderr,
  };
};

/** Stable source path embedded in compatibility warnings from workbook libraries. */
export const in2csvSourcePath = fileURLToPath(import.meta.url).replace(
  /in2csv[/\\]dispatch(\.[^.]+)$/u,
  'in2csv$1',
);

/**
 * Adapts common inference options to workbook datetime formatting.
 *
 * @param {In2csvArgs} args - Parsed conversion options.
 * @returns {TypedOptions} Typed inference configuration using the ISO separator.
 */
export const in2csvInferenceOptions = (args: In2csvArgs): TypedOptions => {
  return {
    ...commonInferenceOptions(args),
    datetimeSeparator: 'T',
  };
};
