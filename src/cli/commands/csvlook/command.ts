import {
  normalizeTypedHeaders,
  parseCommandArgs,
  type PositionalArgs,
  positionalFile,
  validateTypedRows,
} from '@cli/commands/helpers';
import { formatCliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import {
  addCommonOptions,
  commonDialect,
  commonInferenceOptions,
  type CommonOptions,
} from '@cli/options';
import type { CliContext, CliResult } from '@cli/run';
import { expandTypedDecimalText, typedDecimalPlaces } from '@services/inference/decimal-text';
import {
  canonicalTypedDecimalText,
  formatTypedCsvRows,
  inferTypedColumnTypes,
  parseTypedNumber,
} from '@services/inference/typed';
import { csvSniffWarning, parseCsv, valueAt } from '@services/parsing/csv';
import { withCsvReaderLineNumbers } from '@services/parsing/csv-line-numbers';

type CsvlookArgs = {
  maxRows?: number;
  maxColumns?: number;
  maxColumnWidth?: number;
  maxPrecision?: number;
  noNumberEllipsis?: boolean;
  sniffLimit?: number;
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

type NumberColumnFormat = {
  scale: number;
  truncated: boolean;
};

/**
 * Renders a CSV table as an aligned, bounded terminal preview.
 *
 * @param {string[]} argv - Raw csvlook arguments.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {Promise<CliResult>} Formatted table, warnings, and exit status.
 */
export const csvlook = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const args = await parseCommandArgs<CsvlookArgs>('simple-csv-look', argv, (parser) =>
    addCommonOptions(parser)
      .option('max-rows', { type: 'number' })
      .option('max-columns', { type: 'number' })
      .option('max-column-width', { type: 'number' })
      .option('max-precision', { type: 'number' })
      .option('no-number-ellipsis', { type: 'boolean', default: false })
      .option('snifflimit', { alias: 'y', type: 'number', default: 1024 })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
  );
  const inputFile = positionalFile(args);
  const input = await readCommandInput(inputFile, context, args.encoding);
  const inputOptions = {
    ...args,
    sniffBeforeSkipLines: shouldSniffBeforeSkippedStdin(inputFile, args.skipLines),
    stdinTextMode: isStdinInput(inputFile),
  };
  const sniffStderr = csvSniffWarning(input, inputOptions);
  if (input.length === 0) {
    return { exitCode: 0, stdout: withCsvlookBom('||\n|  |\n', args), stderr: sniffStderr };
  }
  const dialect = commonDialect(inputOptions);
  const parsedTable = parseCsv(input, dialect);
  // Suppress the sniffing warning when skipped metadata leaves a delimited header.
  const skippedFileHasDelimitedHeader = hasDelimitedHeaderAfterSkippedLines(
    sniffStderr,
    inputFile,
    args.skipLines,
    parsedTable.headers.length,
  );
  const stderr = skippedFileHasDelimitedHeader ? '' : sniffStderr;
  const table = args.linenumbers
    ? withCsvReaderLineNumbers(parsedTable, input, dialect)
    : parsedTable;
  const normalized = normalizeTypedHeaders(table.headers, context.cwd);
  const tableHeaders = normalized.headers;
  const rawHeaders = tableHeaders;
  const rawTableRows = table.rows;
  const visibleRawRows = rawTableRows.slice(0, args.maxRows);
  try {
    validateTypedRows(rawHeaders, visibleRawRows);
  } catch (error) {
    return {
      exitCode: 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: `${stderr}${normalized.stderr}${formatCliError(error, { argv, command: 'simple-csv-look', cwd: context.cwd })}`,
    };
  }
  const columnTypes = args.noInference
    ? rawHeaders.map(() => 'text' as const)
    : inferTypedColumnTypes(visibleRawRows, rawHeaders.length, commonInferenceOptions(args));
  const visibleColumnCount = args.maxColumns ?? rawHeaders.length;
  const hasHiddenColumns = rawHeaders.length > visibleColumnCount;
  const headers = rawHeaders
    .slice(0, visibleColumnCount)
    .map((header) => truncateCell(header, args));
  const selectedTypes = columnTypes.slice(0, visibleColumnCount);
  if (hasHiddenColumns) {
    headers.push('...');
    selectedTypes.push('text');
  }
  const rawRows = visibleRawRows.map((row) => {
    const selected = rawHeaders.slice(0, visibleColumnCount).map((_, index) => valueAt(row, index));
    return hasHiddenColumns ? [...selected, '...'] : selected;
  });
  const numberFormats = selectedTypes.map((type, index) =>
    type === 'number'
      ? numberColumnFormat(
          rawRows.map((row) => valueAt(row, index)),
          args,
        )
      : { scale: 0, truncated: false },
  );
  const rows = rawRows.map((row) =>
    row.map((cell, index) =>
      formatLookCell(cell, selectedTypes[index], args, numberFormats[index]),
    ),
  );
  const widths = headers.map((header, index) =>
    Math.max(unicodeLength(header), ...rows.map((row) => unicodeLength(row[index]))),
  );
  const format = (row: readonly string[]) =>
    `| ${row.map((cell, index) => alignCell(cell, widths[index], selectedTypes[index])).join(' | ')} |\n`;
  const divider = `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |\n`;
  return {
    exitCode: 0,
    stdout: withCsvlookBom(format(headers) + divider + rows.map(format).join(''), args),
    stderr: `${stderr}${normalized.stderr}`,
  };
};

const isStdinInput = (inputFile: string | undefined): boolean =>
  inputFile === undefined || inputFile === '-';

const shouldSniffBeforeSkippedStdin = (
  inputFile: string | undefined,
  skipLines: number | undefined,
): boolean => isStdinInput(inputFile) && Boolean(skipLines);

const hasDelimitedHeaderAfterSkippedLines = (
  warning: string,
  inputFile: string | undefined,
  skipLines: number | undefined,
  headerCount: number,
): boolean =>
  Boolean(warning) &&
  inputFile !== undefined &&
  inputFile !== '-' &&
  (skipLines ?? 0) > 0 &&
  headerCount > 1;

const withCsvlookBom = (stdout: string, args: CsvlookArgs): string => {
  return `${args.addBom ? '\uFEFF' : ''}${stdout}`;
};

const alignCell = (cell: string, width: number, type: string): string => {
  const padding = ' '.repeat(Math.max(0, width - unicodeLength(cell)));
  return type === 'text' ? `${cell}${padding}` : `${padding}${cell}`;
};

const truncateCell = (value: string, args: CsvlookArgs): string => {
  const characters = Array.from(value);
  if (args.maxColumnWidth !== undefined && characters.length > args.maxColumnWidth) {
    const stop = args.maxColumnWidth - 3;
    const prefixLength = stop < 0 ? Math.max(0, characters.length + stop) : stop;
    return `${characters.slice(0, prefixLength).join('')}...`;
  }
  return value;
};

const unicodeLength = (value: string): number => {
  return Array.from(value).length;
};

const formatLookCell = (
  value: string,
  type: string,
  args: CsvlookArgs,
  numberFormat: NumberColumnFormat,
): string => {
  if (type === 'number') {
    return truncateCell(formatLookNumber(value, args, numberFormat), args);
  }
  const formatted = formatTypedCsvRows(
    [[value]],
    [type as 'boolean' | 'number' | 'date' | 'datetime' | 'text'],
    commonInferenceOptions(args),
  )[0][0];
  const printable = formatted.replace(/\r\n|\r|\n/g, '↵');
  return truncateCell(printable, args);
};

const numberColumnFormat = (values: readonly string[], args: CsvlookArgs): NumberColumnFormat => {
  const maxPrecision = args.maxPrecision ?? 3;
  const maxScale = Math.max(0, ...values.map((value) => typedDecimalPlaces(value, args.locale)));
  return {
    scale: Math.min(maxPrecision, maxScale),
    truncated: maxScale > maxPrecision,
  };
};

const formatLookNumber = (
  value: string,
  args: CsvlookArgs,
  numberFormat: NumberColumnFormat,
): string => {
  const parsed = parseTypedNumber(value, commonInferenceOptions(args));
  if (parsed === undefined) {
    return '';
  }

  const text =
    expandTypedDecimalText(value, args.locale) ??
    canonicalTypedDecimalText(value, args.locale) ??
    String(parsed);
  const rounded = roundDecimalHalfEven(text, numberFormat.scale);
  const [integerPart = '', decimalPart = ''] = rounded.split('.');
  const formatted =
    numberFormat.scale <= 0
      ? groupIntegerPart(integerPart)
      : `${groupIntegerPart(integerPart)}.${decimalPart.padEnd(numberFormat.scale, '0')}`;

  return numberFormat.truncated && !args.noNumberEllipsis ? `${formatted}…` : formatted;
};

const groupIntegerPart = (value: string): string => {
  const sign = value.startsWith('-') ? '-' : '';
  const unsigned = sign ? value.slice(1) : value;
  return `${sign}${unsigned.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
};

const roundDecimalHalfEven = (value: string, scale: number): string => {
  const sign = value.startsWith('-') ? '-' : '';
  const unsigned = sign ? value.slice(1) : value;
  const [integer = '0', fractional = ''] = unsigned.split('.');

  if (fractional.length <= scale) {
    const padded = fractional.padEnd(scale, '0');
    return `${sign}${integer}${scale > 0 ? `.${padded}` : ''}`;
  }

  const keptFractional = fractional.slice(0, scale);
  const discarded = fractional.slice(scale);
  const firstDiscarded = Number(discarded[0]);
  const hasRemainingNonZero = /[1-9]/.test(discarded.slice(1));
  const lastKeptDigit = Number(scale > 0 ? keptFractional.at(-1) : integer.at(-1));
  const shouldRoundUp =
    firstDiscarded > 5 ||
    (firstDiscarded === 5 && (hasRemainingNonZero || lastKeptDigit % 2 === 1));
  const roundedDigits = shouldRoundUp
    ? incrementDecimalDigits(`${integer}${keptFractional}`)
    : `${integer}${keptFractional}`;
  const split = roundedDigits.length - scale;
  const whole = scale > 0 ? roundedDigits.slice(0, split) : roundedDigits;
  const decimal = scale > 0 ? roundedDigits.slice(split).padStart(scale, '0') : '';
  return `${sign}${whole}${scale > 0 ? `.${decimal}` : ''}`;
};

const incrementDecimalDigits = (value: string): string => {
  const digits = value.split('');
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    const next = Number(digits[index]) + 1;
    if (next < 10) {
      digits[index] = String(next);
      return digits.join('');
    }
    digits[index] = '0';
  }
  return `1${digits.join('')}`;
};
