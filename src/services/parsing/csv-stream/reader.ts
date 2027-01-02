import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { StringDecoder } from 'node:string_decoder';

import { parse } from 'csv-parse';

import type { CsvStreamRecord } from '@csv-types/csv';
import { normalizeCsvInputStream } from '@helpers/csv-newlines';
import {
  type CsvDialectOptions,
  parseCsvRecords,
  quoteStringsNumberField,
  resolveDelimiter,
} from '@services/parsing/csv';
import { type CsvFieldSizeOptions, CsvFieldSizeScanner } from '@services/parsing/csv-field-size';
import {
  type CsvRecordBoundary,
  CsvRecordBoundaryScanner,
} from '@services/parsing/csv-record-boundaries';
import { strictCsvStream } from '@services/parsing/csv-strict';

import { prepareCsvReadStream } from './preparation.js';

/**
 * Parses a byte stream into decoded CSV records with bounded memory.
 *
 * The iterator owns and closes its parser pipeline when iteration completes or
 * the consumer stops early.
 *
 * @param {AsyncIterable<Uint8Array>} input - UTF-8 CSV byte chunks.
 * @param {CsvDialectOptions} options - Dialect, sniffing, and normalization rules.
 * @returns {AsyncIterable<string[]>} Decoded records in source order.
 */
export async function* parseCsvRecordStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions = {},
): AsyncIterable<string[]> {
  for await (const item of parseCsvRecordInfoStream(input, options)) {
    yield normalizeCsvStreamRecord(item.record, options.stdinTextMode);
  }
}

export type { CsvStreamRecord } from '@csv-types/csv';

/**
 * Parses a byte stream into records annotated with ending physical line numbers.
 *
 * Streaming and scanned parser paths preserve the same dialect and field-size
 * behavior as whole-document parsing.
 *
 * @param {AsyncIterable<Uint8Array>} input - UTF-8 CSV byte chunks.
 * @param {CsvDialectOptions} options - Dialect, sniffing, and normalization rules.
 * @returns {AsyncIterable<CsvStreamRecord>} Records with one-based ending lines.
 */
export async function* parseCsvRecordInfoStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions = {},
): AsyncIterable<CsvStreamRecord> {
  const prepared = await prepareCsvReadStream(input, options);
  const readOptions = prepared.options;
  const delimiter = resolveDelimiter(readOptions);
  const remainingSource = dropInitialPhysicalLines(
    normalizeCsvInputStream(prepared.input, readOptions.stdinTextMode),
    readOptions.skipLines ?? 0,
  );
  const normalizedSource = readOptions.strict
    ? strictCsvStream(remainingSource, readOptions, delimiter)
    : remainingSource;
  const source =
    readOptions.maxfieldsize === undefined
      ? normalizedSource
      : enforceCsvFieldSizeLimitStream(normalizedSource, {
          ...readOptions,
          delimiter,
        });
  if (requiresScannedCsvStream(readOptions)) {
    yield* parseScannedCsvRecordInfoStream(source, readOptions, delimiter);
    return;
  }
  const quote = readOptions.quoting === 3 ? false : (readOptions.quotechar ?? '"');
  const parser = parse({
    bom: true,
    delimiter,
    record_delimiter: ['\r\n', '\n', '\r'],
    quote,
    escape: quote || undefined,
    ltrim: readOptions.skipInitialSpace,
    relax_column_count: true,
    // Accept quotes inside unquoted fields.
    relax_quotes: true,
    skip_empty_lines: false,
    info: true,
    raw: true,
    cast: csvStreamCast(readOptions),
  });
  const parserSource =
    quote === false ? source : closeUnterminatedQuotedFieldStream(source, readOptions, delimiter);
  const completion = pipeline(Readable.from(parserSource), parser);
  let completed = false;

  try {
    for await (const item of parser) {
      const parsed = item as {
        record: string[];
        raw: string;
        info: { lines: number };
      };
      yield validatedCsvStreamRecord(parsed, readOptions);
    }
    completed = true;
    await completion;
  } catch (error) {
    await completion.catch(() => undefined);
    throw error;
  } finally {
    if (!completed) {
      parser.destroy();
      await completion.catch(() => undefined);
    }
  }
}

const requiresScannedCsvStream = (options: CsvDialectOptions): boolean =>
  options.stdinTextMode === true ||
  options.escapechar !== undefined ||
  Boolean(options.noDoublequote) ||
  Boolean(options.skipInitialSpace) ||
  options.maxfieldsize !== undefined;

const csvStreamCast = (options: CsvDialectOptions) =>
  options.quoting === 2 || options.quoting === 4
    ? (value: string, context: { quoting: boolean }) =>
        context.quoting ? value : quoteStringsNumberField(value)
    : undefined;

const validatedCsvStreamRecord = (
  parsed: { record: string[]; raw: string; info: { lines: number } },
  options: CsvDialectOptions,
): CsvStreamRecord => {
  // csv-parse retains wrapping quotes when relaxed closing-quote syntax has a suffix.
  const record =
    options.quoting !== 3 &&
    parsed.record.some((value) => value.startsWith(options.quotechar ?? '"'))
      ? parseCsvRecords(
          parsed.raw,
          { ...options, skipLines: 0, stdinTextMode: undefined, strict: false },
          1,
          false,
        ).records[0]
      : parsed.record;
  return {
    record: isBlankPhysicalRecord(record, parsed.raw) ? [] : record,
    line: parsed.info.lines,
  };
};

/**
 * Appends the closing quote implied by non-strict parsing at clean EOF.
 *
 * @param {AsyncIterable<Uint8Array>} input - UTF-8 CSV byte chunks.
 * @param {CsvDialectOptions} options - Quoting and field-size rules.
 * @param {string} delimiter - Effective field delimiter.
 * @returns {AsyncIterable<Uint8Array>} Original chunks plus an implied quote when needed.
 */
async function* closeUnterminatedQuotedFieldStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
  delimiter: string,
): AsyncIterable<Uint8Array> {
  const decoder = new StringDecoder('utf8');
  const scanner = new CsvFieldSizeScanner({ ...options, delimiter });

  for await (const chunk of input) {
    scanner.write(decoder.write(Buffer.from(chunk)));
    yield chunk;
  }

  scanner.end(decoder.end());
  if (scanner.inQuotedField) {
    yield Buffer.from(options.quotechar ?? '"');
  }
}

async function* enforceCsvFieldSizeLimitStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvFieldSizeOptions,
): AsyncIterable<Uint8Array> {
  const decoder = new StringDecoder('utf8');
  const validateField =
    options.quoting === 2 || options.quoting === 4
      ? (value: string, quoted: boolean): void => {
          if (!quoted) quoteStringsNumberField(value);
        }
      : undefined;
  const scanner = new CsvFieldSizeScanner(options, 1, {
    rejectBareCarriageReturn: options.stdinTextMode === true,
    validateField,
  });

  for await (const chunk of input) {
    const result = scanner.write(decoder.write(Buffer.from(chunk)));
    if (result.output) yield Buffer.from(result.output);
    if (result.error) throw result.error;
  }

  const result = scanner.end(decoder.end());
  if (result.output) yield Buffer.from(result.output);
  if (result.error) throw result.error;
}

async function* parseScannedCsvRecordInfoStream(
  input: AsyncIterable<Uint8Array>,
  options: CsvDialectOptions,
  delimiter: string,
): AsyncIterable<CsvStreamRecord> {
  const decoder = new StringDecoder('utf8');
  const scanner = new CsvRecordBoundaryScanner(options, delimiter);
  let line = 0;
  let fieldLine = 1;
  let sourceStart = true;

  for await (const chunk of input) {
    const value = decoder.write(Buffer.from(chunk));
    for (const boundary of scanner.write(value)) {
      const parsed = parseScannedCsvRecord(boundary, options, delimiter, fieldLine, sourceStart);
      sourceStart = false;
      fieldLine = parsed.fieldLine;
      line += boundary.lineSpan;
      yield { record: parsed.record, line };
    }
  }

  for (const boundary of scanner.end(decoder.end())) {
    const parsed = parseScannedCsvRecord(boundary, options, delimiter, fieldLine, sourceStart);
    sourceStart = false;
    fieldLine = parsed.fieldLine;
    line += boundary.lineSpan;
    yield { record: parsed.record, line };
  }
}

const parseScannedCsvRecord = (
  boundary: CsvRecordBoundary,
  options: CsvDialectOptions,
  delimiter: string,
  fieldLine: number,
  sourceStart: boolean,
): { record: string[]; fieldLine: number } => {
  const parsed = parseCsvRecords(
    boundary.raw,
    {
      ...options,
      delimiter,
      noHeaderRow: true,
      skipLines: 0,
      strict: false,
    },
    fieldLine,
    sourceStart,
  );
  assert.equal(parsed.records.length, 1, 'CSV record boundary must parse to exactly one row');
  return {
    record: parsed.records[0],
    fieldLine: parsed.nextLine,
  };
};

async function* dropInitialPhysicalLines(
  input: AsyncIterable<Uint8Array>,
  count: number,
): AsyncIterable<Uint8Array> {
  let remaining = Math.max(0, count);
  let skipLineFeed = false;

  for await (const chunk of input) {
    let offset = 0;
    if (skipLineFeed && chunk.length > 0) {
      if (chunk[0] === 0x0a) offset = 1;
      skipLineFeed = false;
    }

    while (remaining > 0 && offset < chunk.length) {
      const byte = chunk[offset];
      offset += 1;
      if (byte === 0x0a) {
        remaining -= 1;
      } else if (byte === 0x0d) {
        remaining -= 1;
        if (offset < chunk.length && chunk[offset] === 0x0a) {
          offset += 1;
        } else if (offset === chunk.length) {
          skipLineFeed = true;
        }
      }
    }

    if (remaining === 0 && !skipLineFeed && offset < chunk.length) {
      yield chunk.subarray(offset);
    }
  }
}

const isBlankPhysicalRecord = (
  record: readonly (string | null | undefined)[],
  raw: string,
): boolean => {
  return (
    record.length === 1 && record[0] === '' && (raw === '\n' || raw === '\r' || raw === '\r\n')
  );
};

/**
 * Normalizes embedded CSV newlines after stream parsing.
 *
 * A new array is always returned; stdin text mode also converts carriage
 * returns according to Python's text-stream behavior.
 *
 * @param {readonly string[]} record - Parsed record to copy and normalize.
 * @param {boolean | undefined} stdinTextMode - Newline compatibility mode.
 * @returns {string[]} Newly allocated normalized record.
 */
export const normalizeCsvStreamRecord = (
  record: readonly string[],
  stdinTextMode: boolean | undefined,
): string[] => {
  if (stdinTextMode === undefined) return [...record];
  return record.map((value) =>
    value.replaceAll('\r\n', stdinTextMode ? '\n\n' : '\n').replaceAll('\r', '\n'),
  );
};
