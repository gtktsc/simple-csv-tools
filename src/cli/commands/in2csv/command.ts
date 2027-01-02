import { VERSION } from '@package-version';
import { FixedWidthError, fixedWidthRows, geoJsonTextToRows } from '@adapters/convert';
import { readDbfTable } from '@adapters/dbf';
import { readOdsWorkbook } from '@adapters/ods';
import { readXlsWorkbook } from '@adapters/xls';
import { readXlsxWorkbook } from '@adapters/xlsx';
import {
  detectArgparseSpecialAction,
  positionalFile,
  validateTypedRows,
} from '@cli/commands/helpers';
import { parseIn2csvArgs } from '@cli/commands/in2csv/args';
import {
  finalizeIn2csv,
  ndjsonLines,
  normalizeIn2csvHeaders,
  resolveIn2csvFormat,
  SUPPORTED_FORMATS,
} from '@cli/commands/in2csv/dispatch';
import { jsonRowsToCsv, jsonTypeName } from '@cli/commands/in2csv/json';
import { in2csvArgError } from '@cli/commands/in2csv/validation';
import {
  excelCsvRows,
  excelRawCsvRows,
  formatWorkbookNames,
  in2csvInferenceOptions,
  resolveJsonKey,
  selectWorkbookSheet,
  writeWorkbookSheets,
  writeXlsWorkbookSheets,
  xlsxExtensionWarning,
} from '@cli/commands/in2csv/workbook';
import { CliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import { commonDialect } from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { requireTextColumns } from '@cli/text-columns';
import type { In2csvArgs } from '@csv-types/in2csv';
import { isJsonNumber, isJsonObject, parseJson } from '@helpers/json-values';
import { formatTypedCsvRows, inferTypedColumnTypes } from '@services/inference/typed';
import { csvSniffWarning, type CsvTable, parseCsv } from '@services/parsing/csv';

/**
 * Converts supported tabular, workbook, fixed-width, or JSON inputs to CSV.
 *
 * @param {string[]} argv - Raw in2csv arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Converted CSV, warnings, and exit status.
 */
export const in2csv = async (argv: string[], context: CliContext): Promise<CliResult> => {
  if (detectArgparseSpecialAction('simple-csv-in2csv', argv) === 'version') {
    return { exitCode: 0, stdout: `simple-csv-in2csv ${VERSION}\n`, stderr: '' };
  }
  const args = await parseIn2csvArgs(argv);
  const file = positionalFile(args);
  const format = resolveIn2csvFormat(args, file);
  const validation = validateIn2csvFormat(args, file, format);
  if (validation) return validation;
  const supportedFormat = format as string;
  if (supportedFormat === 'xlsx' || supportedFormat === 'ods') {
    return in2csvWorkbook(args, file, context, supportedFormat);
  }
  if (supportedFormat === 'xls') {
    return in2csvXls(args, file, context);
  }
  if (supportedFormat === 'dbf') {
    return in2csvDbf(args, file, context);
  }
  const input = await readCommandInput(file, context, args.encoding);
  return in2csvTextFormat(supportedFormat, input, args, file, context);
};

const validateIn2csvFormat = (
  args: In2csvArgs,
  file: string | undefined,
  format: string | undefined,
): CliResult | undefined => {
  if (format === undefined)
    return in2csvArgError(
      !file || file === '-'
        ? 'You must specify a format when providing input as piped data via STDIN.'
        : 'Unable to automatically determine the format of the input file. Try specifying a format with --format.',
    );
  if (!SUPPORTED_FORMATS.has(format))
    return in2csvArgError(
      args.format === undefined
        ? 'Unable to automatically determine the format of the input file. Try specifying a format with --format.'
        : `argument -f/--format: invalid choice: '${format}' (choose from 'csv', 'dbf', 'fixed', 'geojson', 'json', 'ndjson', 'ods', 'xls', 'xlsx')`,
    );
  if (args.names && !['ods', 'xls', 'xlsx'].includes(format))
    return in2csvArgError('You cannot use the -n or --names options with non-Excel files.');
  if (format === 'fixed' && !args.schema)
    return {
      exitCode: 1,
      stdout: '',
      stderr: 'ValueError: schema must not be null when format is "fixed"\n',
    };
  if (format === 'ndjson' && args.key)
    return {
      exitCode: 1,
      stdout: '',
      stderr: 'ValueError: key and newline may not be specified together.\n',
    };
  return undefined;
};

const in2csvWorkbook = async (
  args: In2csvArgs,
  file: string | undefined,
  context: CliContext,
  format: 'ods' | 'xlsx',
): Promise<CliResult> => {
  const input = {
    stdin: context.stdin,
    stdinBuffer: context.stdinBuffer,
    readStdin: context.readStdin,
    readStdinBuffer: context.readStdinBuffer,
  };
  const workbook =
    format === 'ods'
      ? await readOdsWorkbook(file, context.cwd, input)
      : await readXlsxWorkbook(file, context.cwd, {
          ...input,
          resetDimensions: args.resetDimensions,
        });
  if (args.names)
    return {
      exitCode: 0,
      stdout: `${args.addBom ? '\uFEFF' : ''}${formatWorkbookNames(workbook)}`,
      stderr: '',
    };
  const rows = excelCsvRows(selectWorkbookSheet(workbook, args.sheet).rows, args);
  const otherSheets = args.writeSheets ? workbook.sheets : [];
  requireTextColumns(args, [
    ...rows.slice(0, 1),
    ...otherSheets.flatMap((sheet) => excelCsvRows(sheet.rows, args).slice(0, 1)),
  ]);
  const normalizedRows = normalizeIn2csvHeaders(rows, context.cwd);
  await writeWorkbookSheets(workbook, args, file, context.cwd);
  return {
    exitCode: 0,
    stdout: finalizeIn2csv(normalizedRows.rows, args),
    stderr: `${xlsxExtensionWarning(workbook)}${normalizedRows.stderr}`,
  };
};

const in2csvXls = async (
  args: In2csvArgs,
  file: string | undefined,
  context: CliContext,
): Promise<CliResult> => {
  const workbook = await readXlsWorkbook(file, context.cwd, args.encodingXls, {
    stdin: context.stdin,
    stdinBuffer: context.stdinBuffer,
    readStdin: context.readStdin,
    readStdinBuffer: context.readStdinBuffer,
  });
  const bom = args.addBom ? '\uFEFF' : '';
  if (args.names)
    return {
      exitCode: 0,
      stdout: `${bom}${formatWorkbookNames(workbook)}`,
      stderr: workbook.warnings,
    };
  const rows = excelRawCsvRows(selectWorkbookSheet(workbook, args.sheet), args);
  const otherSheets = args.writeSheets ? workbook.sheets : [];
  requireTextColumns(args, [
    ...rows.slice(0, 1),
    ...otherSheets.flatMap((sheet) => excelRawCsvRows(sheet, args).slice(0, 1)),
  ]);
  const normalizedRows = normalizeIn2csvHeaders(rows, context.cwd);
  const stdout = finalizeIn2csv(normalizedRows.rows, { ...args, addBom: false });
  await writeXlsWorkbookSheets(workbook, args, file, context.cwd);
  return {
    exitCode: 0,
    stdout: `${bom}${stdout}`,
    stderr: `${workbook.warnings}${normalizedRows.stderr}`,
  };
};

const in2csvDbf = async (
  args: In2csvArgs,
  file: string | undefined,
  context: CliContext,
): Promise<CliResult> => {
  const table = await readDbfTable(file, context.cwd, args.encoding);
  const dataRows = inferredCsvRows(table, args);
  const normalizedRows = normalizeIn2csvHeaders([table.headers, ...dataRows], context.cwd);
  return {
    exitCode: 0,
    stdout: finalizeIn2csv(normalizedRows.rows, args),
    stderr: normalizedRows.stderr,
  };
};

const in2csvTextFormat = async (
  format: string,
  input: string,
  args: In2csvArgs,
  file: string | undefined,
  context: CliContext,
): Promise<CliResult> => {
  if (format === 'csv') return in2csvCsv(input, args, file, context.cwd);
  if (format === 'fixed') return in2csvFixed(input, args, context);
  if (format === 'json') return in2csvJson(input, args, context.cwd);
  if (format === 'ndjson') {
    const values = ndjsonLines(input).map((line) =>
      resolveJsonKey(
        parseJson(line, { preserveNumberText: true, preserveObjectOrder: true }),
        args.key,
      ),
    );
    const result = jsonRowsToCsv(values, args, context.cwd);
    return { exitCode: 0, ...result };
  }
  if (format === 'geojson') {
    return {
      exitCode: 0,
      stdout: finalizeIn2csv(geoJsonTextToRows(input), { ...args, linenumbers: false }),
      stderr: '',
    };
  }
  throw new CliError(`Unsupported input format: ${format}`, 2);
};

const inferredCsvRows = ({ headers, rows }: CsvTable, args: In2csvArgs): string[][] => {
  requireTextColumns(args, [headers]);
  if (args.noInference) return rows;
  const options = in2csvInferenceOptions(args, headers);
  return formatTypedCsvRows(rows, inferTypedColumnTypes(rows, headers.length, options), options);
};

const in2csvCsv = (
  input: string,
  args: In2csvArgs,
  file: string | undefined,
  cwd: string,
): CliResult => {
  const inputOptions = {
    ...args,
    stdinTextMode: !file || file === '-',
  };
  const stderr = csvSniffWarning(input, inputOptions);
  const table = parseCsv(input, commonDialect(inputOptions));
  validateTypedRows(table.headers, table.rows);
  const normalizedRows = normalizeIn2csvHeaders(
    [table.headers, ...inferredCsvRows(table, args)],
    cwd,
  );
  return {
    exitCode: 0,
    stdout: finalizeIn2csv(normalizedRows.rows, args),
    stderr: `${stderr}${normalizedRows.stderr}`,
  };
};

const in2csvFixed = async (
  input: string,
  args: In2csvArgs,
  context: CliContext,
): Promise<CliResult> => {
  const schemaInput = await readCommandInput(args.schema, context, args.encoding);
  try {
    const rows = fixedWidthRows(input, schemaInput, { skipLines: args.skipLines });
    return {
      exitCode: 0,
      stdout: finalizeIn2csv(rows, { ...args, linenumbers: false }),
      stderr: '',
    };
  } catch (error) {
    if (error instanceof FixedWidthError)
      throw new Error(`ValueError: ${error.message}`, { cause: error });
    throw error;
  }
};

const in2csvJson = (input: string, args: In2csvArgs, cwd: string): CliResult => {
  const value = parseJson(input, { preserveNumberText: true, preserveObjectOrder: true });
  if (!args.key && isJsonObject(value))
    throw new Error(
      'TypeError: When converting a JSON document with a top-level dictionary element, a key must be specified.',
    );
  const resolvedValue = resolveJsonKey(value, args.key);
  if (isNonIterableJsonValue(resolvedValue))
    throw new Error(`TypeError: '${jsonTypeName(resolvedValue)}' object is not iterable`);
  const result = jsonRowsToCsv(
    typeof resolvedValue === 'string' ? Array.from(resolvedValue) : resolvedValue,
    args,
    cwd,
  );
  return { exitCode: 0, ...result };
};

const isNonIterableJsonValue = (value: unknown): boolean =>
  isJsonNumber(value) || typeof value === 'number' || typeof value === 'boolean' || value === null;
