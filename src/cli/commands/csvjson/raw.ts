import { parse as parseCsvSync } from 'csv-parse/sync';

import { geoJsonCoordinate, resolveGeoJsonSelectorIndex } from '@cli/commands/csvjson/geojson';
import { parseGeoJsonGeometry } from '@cli/commands/csvjson/geometry';
import {
  prepareRawCsvInitialSpace,
  restoreRawCsvErrorLines,
} from '@cli/commands/csvjson/raw-source';
import { jsonFloat, jsonStringify } from '@cli/commands/csvjson/serialization';
import {
  orderedJsonObject,
  rawJson,
  setOrderedEntry,
  withCsvjsonBom,
} from '@cli/commands/csvjson/standard';
import { asErrorMessage, formatCliError } from '@cli/errors';
import type { CliContext, CliResult } from '@cli/run';
import type { CsvjsonArgs, CsvjsonValue, OrderedJsonObject } from '@csv-types/csvjson';
import { jsonFloatText } from '@helpers/json-values';
import { stringRepr } from '@helpers/value-repr';
import { parseNumericFloat } from '@services/inference/number-format';
import {
  type CsvDialectOptions,
  CsvParseError,
  parseCsv,
  prepareCsvRead,
} from '@services/parsing/csv';

type RawCsvCell = string | number | null;

type RawCsvRecordInfo = {
  record: RawCsvCell[];
  raw: string;
};

class RawCsvParseError extends Error {
  readonly records: RawCsvCell[][];

  constructor(message: string, records: readonly RawCsvCell[][], options?: ErrorOptions) {
    super(message, options);
    this.records = records.map((record) => [...record]);
  }
}

/**
 * Serializes CSV as JSON while preserving source numeric spelling.
 * On parse failure, preserves completed rows in partial JSON output.
 *
 * @param {string} input - Complete CSV source text.
 * @param {CsvDialectOptions} dialect - Resolved parser dialect.
 * @param {CsvjsonArgs} args - Parsed csvjson options.
 * @param {string[]} argv - Raw arguments used in diagnostics.
 * @param {CliContext} context - Working directory and injectable input sources.
 * @returns {CliResult} JSON output, including any safe partial output, and exit status.
 */
export const rawCsvjsonResult = (
  input: string,
  dialect: CsvDialectOptions,
  args: CsvjsonArgs,
  argv: string[],
  context: CliContext,
): CliResult => {
  let records: RawCsvCell[][];
  let parseError: Error | undefined;
  try {
    records = parseRawCsvRecords(input, dialect);
  } catch (error) {
    if (error instanceof RawCsvParseError) {
      records = error.records;
      parseError = error;
    } else if (error instanceof CsvParseError) {
      records = error.records;
      parseError = error;
    } else {
      return rawCsvjsonError(error, args, argv, context);
    }
  }

  if (records.length === 0) {
    return rawCsvjsonError(parseError ?? new Error('StopIteration: '), args, argv, context);
  }

  const [rawHeaders, ...rows] = records;
  const headers = rawHeaders.map(rawHeaderName);
  const result =
    args.lat && args.lon
      ? rawGeoJsonResult(headers, rows, args)
      : {
          exitCode: 0,
          stdout: withCsvjsonBom(
            rows
              .map((row) => jsonStringify(rawRowToObject(headers, row), args.indent))
              .join('\n')
              .concat(rows.length > 0 ? '\n' : ''),
            args,
          ),
          stderr: '',
        };

  if (!parseError || result.exitCode !== 0) {
    return result;
  }
  return {
    exitCode: 1,
    stdout: result.stdout,
    stderr: formatCliError(parseError, { argv, command: 'simple-csv-json', cwd: context.cwd }),
  };
};

const rawCsvjsonError = (
  error: unknown,
  args: CsvjsonArgs,
  argv: string[],
  context: CliContext,
): CliResult => {
  return {
    exitCode: 1,
    stdout: args.addBom ? '\uFEFF' : '',
    stderr: formatCliError(error, { argv, command: 'simple-csv-json', cwd: context.cwd }),
  };
};

const parseRawCsvRecords = (input: string, dialect: CsvDialectOptions): RawCsvCell[][] => {
  const rawDialect = { ...dialect, noHeaderRow: false };
  const prepared = prepareCsvRead(input, rawDialect);
  const source = prepared.source.startsWith('\uFEFF') ? prepared.source.slice(1) : prepared.source;
  if (source.length === 0) {
    return [];
  }

  const quoting = prepared.options.quoting ?? 0;
  if (![2, 4, 5].includes(quoting)) {
    const table = parseCsv(input, rawDialect);
    return [table.headers, ...table.rows];
  }

  const quote = prepared.options.quotechar ?? '"';
  const initialSpaceSource = prepared.options.skipInitialSpace
    ? prepareRawCsvInitialSpace(source, prepared.options)
    : undefined;
  const completedRecords: RawCsvCell[][] = [];
  let parsed: RawCsvRecordInfo[];
  try {
    parsed = parseCsvSync(initialSpaceSource?.source ?? prepared.source, {
      bom: initialSpaceSource === undefined,
      delimiter: prepared.options.delimiter,
      quote,
      escape: prepared.options.escapechar ?? quote,
      relax_column_count: true,
      relax_quotes: true,
      skip_empty_lines: false,
      info: true,
      raw: true,
      cast: (value, castContext) => {
        const normalized = normalizeRawCsvText(value, Boolean(prepared.options.stdinTextMode));
        if ((quoting === 2 || quoting === 4) && !castContext.quoting) {
          if (normalized === '') {
            return quoting === 4 ? null : '';
          }
          return parseRawFloat(normalized);
        }
        if (quoting === 5 && !castContext.quoting && normalized === '') {
          return null;
        }
        return normalized;
      },
      on_record: (recordInfo) => {
        const item = recordInfo as unknown as RawCsvRecordInfo;
        item.raw = initialSpaceSource?.records[completedRecords.length] ?? item.raw;
        completedRecords.push(isBlankRawCsvRecord(item.raw) ? [] : item.record);
        return recordInfo;
      },
    }) as unknown as RawCsvRecordInfo[];
  } catch (error) {
    restoreRawCsvErrorLines(error, initialSpaceSource?.removedLines ?? 0);
    throw new RawCsvParseError(asErrorMessage(error), completedRecords, { cause: error });
  }
  const records = parsed.map((item) => (isBlankRawCsvRecord(item.raw) ? [] : item.record));
  try {
    parseCsv(input, { ...rawDialect, quoting: 0 });
  } catch (error) {
    if (error instanceof CsvParseError) {
      throw new RawCsvParseError(error.message, records.slice(0, error.records.length), {
        cause: error,
      });
    }
    throw error;
  }
  return records;
};

const parseRawFloat = (value: string): number => {
  const parsed = parseNumericFloat(value);
  if (parsed === undefined) {
    throw new Error(`ValueError: could not convert string to float: ${stringRepr(value)}`);
  }
  return parsed;
};

const isBlankRawCsvRecord = (raw: string): boolean => {
  return raw === '\n' || raw === '\r' || raw === '\r\n';
};

const normalizeRawCsvText = (value: string, stdinTextMode: boolean): string => {
  return value.replaceAll('\r\n', stdinTextMode ? '\n\n' : '\n').replaceAll('\r', '\n');
};

const rawHeaderName = (value: RawCsvCell): string => {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'number') {
    return jsonFloatText(value);
  }
  return value;
};

/**
 * Maps a raw row to an order-preserving object without normalizing numeric tokens.
 *
 * Duplicate headers replace the earlier value in place, matching object-key ordering.
 *
 * @param {readonly string[]} headers - Output property names in source order.
 * @param {readonly RawCsvCell[]} row - Raw cells, possibly shorter than the header row.
 * @returns {OrderedJsonObject} Branded entries ready for lossless serialization.
 */
export const rawRowToObject = (
  headers: readonly string[],
  row: readonly RawCsvCell[],
): OrderedJsonObject => {
  const entries: Array<[string, unknown]> = [];
  const indexes = new Map<string, number>();
  headers.forEach((header, index) => {
    const value = row[index];
    setOrderedEntry(
      entries,
      indexes,
      header,
      index >= row.length
        ? null
        : typeof value === 'number'
          ? rawJson(jsonFloatText(value), jsonFloatText(value))
          : value,
    );
  });
  return orderedJsonObject(entries);
};

type RawGeoJsonSelectors = {
  lat?: number;
  lon?: number;
  type?: number;
  geometry?: number;
  key?: number;
};

const rawGeoJsonResult = (
  headers: readonly string[],
  rows: readonly RawCsvCell[][],
  args: CsvjsonArgs,
): CliResult => {
  let selectors: RawGeoJsonSelectors;
  try {
    selectors = {
      lat: resolveGeoJsonSelectorIndex(args.lat, headers, args),
      lon: resolveGeoJsonSelectorIndex(args.lon, headers, args),
      type: resolveGeoJsonSelectorIndex(args.type, headers, args),
      geometry: resolveGeoJsonSelectorIndex(args.geometry, headers, args),
      key: resolveGeoJsonSelectorIndex(args.key, headers, args),
    };
  } catch (error) {
    return {
      exitCode: 1,
      stdout: args.addBom ? '\uFEFF' : '',
      stderr: `${asErrorMessage(error)}\n`,
    };
  }

  let stdout = '';
  for (const row of rows) {
    try {
      stdout += `${jsonStringify(rawGeoJsonFeature(headers, row, selectors), args.indent)}\n`;
    } catch (error) {
      return {
        exitCode: 1,
        stdout: withCsvjsonBom(stdout, args),
        stderr: `${asErrorMessage(error)}\n`,
      };
    }
  }
  return { exitCode: 0, stdout: withCsvjsonBom(stdout, args), stderr: '' };
};

const rawGeoJsonFeature = (
  headers: readonly string[],
  row: readonly RawCsvCell[],
  selectors: RawGeoJsonSelectors,
): Record<string, unknown> => {
  const propertyEntries: Array<[string, unknown]> = [];
  const propertyIndexes = new Map<string, number>();
  const properties = orderedJsonObject(propertyEntries);
  const excluded = new Set([selectors.type, selectors.lat, selectors.lon, selectors.geometry]);
  const feature: Record<string, unknown> = { type: 'Feature', properties };

  row.forEach((value, index) => {
    if (value === null || excluded.has(index)) {
      return;
    }
    if (index === selectors.key) {
      feature.id = rawCsvjsonValue(value);
      return;
    }
    if (rawCsvCellTruthy(value)) {
      const header = headers[index];
      if (header === undefined) {
        throw new Error('IndexError: list index out of range');
      }
      setOrderedEntry(propertyEntries, propertyIndexes, header, rawCsvjsonValue(value));
    }
  });

  feature.geometry = rawGeoJsonGeometry(row, selectors);
  return feature;
};

const rawGeoJsonGeometry = (
  row: readonly RawCsvCell[],
  selectors: RawGeoJsonSelectors,
): unknown => {
  if (selectors.geometry !== undefined) {
    const value = rawCsvCellAt(row, selectors.geometry);
    if (typeof value !== 'string') {
      const type = value === null ? 'NoneType' : 'float';
      throw new Error(`TypeError: the JSON object must be str, bytes or bytearray, not ${type}`);
    }
    return parseGeoJsonGeometry(value);
  }

  const lon = geoJsonCoordinate(rawCsvCellAt(row, selectors.lon));
  if (lon === undefined) {
    return null;
  }
  const lat = geoJsonCoordinate(rawCsvCellAt(row, selectors.lat));
  if (lat === undefined || lon === 0 || lat === 0) {
    return null;
  }
  return { type: 'Point', coordinates: [jsonFloat(lon), jsonFloat(lat)] };
};

const rawCsvCellAt = (row: readonly RawCsvCell[], index: number | undefined): RawCsvCell => {
  if (index === undefined || index >= row.length) {
    throw new Error('IndexError: list index out of range');
  }
  return row[index] ?? null;
};

const rawCsvjsonValue = (value: RawCsvCell): CsvjsonValue => {
  return typeof value === 'number' ? rawJson(jsonFloatText(value), jsonFloatText(value)) : value;
};

const rawCsvCellTruthy = (value: Exclude<RawCsvCell, null>): boolean => {
  return typeof value === 'number' ? value !== 0 : value.length > 0;
};
