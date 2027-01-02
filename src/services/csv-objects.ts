import type {
  CsvCast,
  CsvCastOptions,
  CsvChunks,
  CsvObject,
  CsvObjectParseOptions,
  CsvObjectStringifyOptions,
  CsvRow,
  CsvScalar,
} from '@csv-types/public-csv';
import { parseCsv, stringifyCsv, stringifyCsvStream } from '@services/csv';
import { castCsvCell } from '@services/csv-cells';
import { csvByteChunks } from '@services/csv-chunks';
import { parserDialect, shapeRow } from '@services/csv-options';
import { CsvRangeError } from '@services/errors';
import { normalizeCsvStreamRecord, parseCsvRecordInfoStream } from '@services/parsing/csv-stream';

type ObjectOptions = CsvObjectParseOptions | CsvCastOptions<unknown>;

type ObjectColumn = { readonly name: string; readonly index: number };

/** Names of the output properties and the cell each one reads. */
type ObjectColumns = { readonly width: number; readonly columns: readonly ObjectColumn[] };

type ParseCsvObjects = {
  (text: string, options?: CsvObjectParseOptions): CsvObject[];
  (text: string, options: CsvCastOptions & { cast: boolean }): Array<Record<string, CsvScalar>>;
  <T>(text: string, options: CsvCastOptions<T>): Array<Record<string, T | null>>;
};

type ParseCsvObjectStream = {
  (input: CsvChunks, options?: CsvObjectParseOptions): AsyncIterable<CsvObject>;
  (
    input: CsvChunks,
    options: CsvCastOptions & { cast: boolean },
  ): AsyncIterable<Record<string, CsvScalar>>;
  <T>(input: CsvChunks, options: CsvCastOptions<T>): AsyncIterable<Record<string, T | null>>;
};

/**
 * Parse header-first CSV into plain objects.
 *
 * @param {string} text - Complete decoded CSV source.
 * @param {CsvObjectParseOptions | CsvCastOptions} options - Header, cast, ragged-row, and dialect controls.
 * @returns {CsvObject[]} Objects keyed by resolved headers.
 * @throws {CsvRangeError} When a header is repeated or a row is too wide and the options forbid it.
 */
export const parseCsvObjects: ParseCsvObjects = (
  text: string,
  options: ObjectOptions = {},
): never[] => {
  const rows = parseCsv(text, { ...options, trim: false, skipEmptyRows: false });
  const objects: unknown[] = [];
  let columns = initialColumns(options);
  if (columns === undefined && options.header === false) {
    columns = positionColumns(rows.reduce((width, row) => Math.max(width, row.length), 0));
  }
  for (const [index, source] of rows.entries()) {
    const row = objectRow(source, options);
    if (row === undefined) continue;
    if (columns === undefined) {
      columns = headerColumns(row, options);
      continue;
    }
    checkRowWidth(row, columns.width, options, () => recordLine(rows, index, options));
    objects.push(rowObject(row, columns, options, objects.length));
  }
  return objects as never[];
};

/**
 * Parse header-first CSV chunks into plain objects without buffering the input.
 *
 * With `header: false` every object is as wide as its own row.
 *
 * @param {CsvChunks} input - Ordered UTF-8 byte chunks or text chunks.
 * @param {CsvObjectParseOptions | CsvCastOptions} options - Header, cast, ragged-row, and dialect controls.
 * @returns {AsyncIterable<CsvObject>} Objects emitted as records complete.
 * @throws {CsvRangeError} While iterating, when a header is repeated or a row is too wide.
 */
export const parseCsvObjectStream = ((input: CsvChunks, options: ObjectOptions = {}) =>
  readObjects(input, options)) as ParseCsvObjectStream;

async function* readObjects(input: CsvChunks, options: ObjectOptions): AsyncIterable<unknown> {
  const dialect = parserDialect(options);
  let columns = initialColumns(options);
  let count = 0;
  let line = 1 + (options.skipLines ?? 0);
  for await (const { record } of parseCsvRecordInfoStream(csvByteChunks(input), dialect)) {
    const recordStart = line;
    line += 1 + lineBreaks(record);
    const row = objectRow(normalizeCsvStreamRecord(record, dialect.stdinTextMode), options);
    if (row === undefined) continue;
    if (columns === undefined && options.header !== false) {
      columns = headerColumns(row, options);
      continue;
    }
    const rowColumns = columns ?? positionColumns(row.length);
    checkRowWidth(row, rowColumns.width, options, () => recordStart);
    yield rowObject(row, rowColumns, options, count);
    count += 1;
  }
}

const initialColumns = (options: ObjectOptions): ObjectColumns | undefined =>
  options.headers === undefined ? undefined : namedColumns([...options.headers], options);

const headerColumns = (row: CsvRow, options: ObjectOptions): ObjectColumns => {
  const { mapHeader } = options;
  return namedColumns(
    mapHeader === undefined ? [...row] : row.map((name, column) => mapHeader(name, column)),
    options,
  );
};

const positionColumns = (width: number): ObjectColumns => ({
  width,
  columns: Array.from({ length: width }, (_value, index) => ({ name: String(index + 1), index })),
});

const namedColumns = (
  names: ReadonlyArray<string | null>,
  options: ObjectOptions,
): ObjectColumns => {
  const reserved = new Set(names);
  const used = new Set<string>();
  const suffixes = new Map<string, number>();
  const columns: ObjectColumn[] = [];
  for (const [index, name] of names.entries()) {
    if (name === null) continue;
    let unique = name;
    if (used.has(name)) {
      if (options.duplicateHeaders === 'error') {
        throw new CsvRangeError('ERR_CSV_INVALID_VALUE', `Duplicate CSV header: ${name}`, {
          path: 'headers',
          column: index + 1,
        });
      }
      if (options.duplicateHeaders === 'rename') {
        let suffix = suffixes.get(name) ?? 1;
        do {
          suffix += 1;
          unique = `${name}_${suffix}`;
        } while (used.has(unique) || reserved.has(unique));
        suffixes.set(name, suffix);
      }
    }
    used.add(unique);
    columns.push({ name: unique, index });
  }
  return { width: names.length, columns };
};

/** Blank lines hold no record, so they never become objects. */
const objectRow = (source: CsvRow, options: ObjectOptions): CsvRow | undefined =>
  source.length === 0 ? undefined : shapeRow(source, options);

const checkRowWidth = (
  row: CsvRow,
  width: number,
  options: ObjectOptions,
  line: () => number,
): void => {
  if (options.extraColumns === 'ignore' || row.length <= width) return;
  const rowLine = line();
  throw new CsvRangeError(
    'ERR_CSV_INVALID_VALUE',
    `line ${rowLine} contains ${row.length} cells for ${width} headers`,
    { line: rowLine },
  );
};

const recordLine = (rows: readonly CsvRow[], index: number, options: ObjectOptions): number =>
  rows
    .slice(0, index)
    .reduce((line, row) => line + 1 + lineBreaks(row), 1 + (options.skipLines ?? 0));

const lineBreaks = (row: CsvRow): number =>
  row.reduce((count, cell) => count + (cell.match(/\r\n|\r|\n/gu)?.length ?? 0), 0);

const rowObject = (
  row: CsvRow,
  { columns }: ObjectColumns,
  options: ObjectOptions,
  position: number,
): Record<string, unknown> => {
  const cast: CsvCast<unknown> | undefined =
    options.cast === true ? castCsvCell : options.cast || undefined;
  return Object.fromEntries(
    columns.map(({ name, index }) => {
      const value = row.at(index);
      if (value === undefined) return [name, options.missingValue ?? null];
      return [name, cast ? cast(value, { header: name, column: index, row: position }) : value];
    }),
  );
};

/**
 * Serialize plain objects as header-first CSV.
 *
 * @param {readonly object[]} objects - Records serialized without mutation.
 * @param {CsvObjectStringifyOptions} options - Header selection and CSV dialect controls.
 * @returns {string} Complete CSV text with deterministic discovered-header order.
 */
export const stringifyCsvObjects = (
  objects: readonly object[],
  options: CsvObjectStringifyOptions = {},
): string => {
  const { header = true, headers: explicitHeaders, ...csv } = options;
  const headers =
    explicitHeaders === undefined
      ? [...new Set(objects.flatMap((object) => Object.keys(object)))]
      : [...explicitHeaders];
  const dataRows = objects.map((object) => objectCells(object, headers));
  return stringifyCsv(header ? [headers, ...dataRows] : dataRows, csv);
};

/**
 * Serialize plain objects into CSV chunks without buffering the complete output.
 *
 * Column names come from `headers` or from the first object. A later object
 * with a new key is an error, because the header row is already written.
 *
 * @param {AsyncIterable<object> | Iterable<object>} objects - Record source.
 * @param {CsvObjectStringifyOptions} options - Header selection and CSV dialect controls.
 * @returns {AsyncIterable<Uint8Array>} UTF-8 chunks in record order.
 * @throws {CsvRangeError} While iterating, when an object has a key without a column.
 */
export const stringifyCsvObjectStream = (
  objects: AsyncIterable<object> | Iterable<object>,
  options: CsvObjectStringifyOptions = {},
): AsyncIterable<Uint8Array> => {
  const { header = true, headers, ...csv } = options;
  return stringifyCsvStream(objectRows(objects, header, headers), csv);
};

async function* objectRows(
  objects: AsyncIterable<object> | Iterable<object>,
  header: boolean,
  explicitHeaders: readonly string[] | undefined,
): AsyncIterable<readonly unknown[]> {
  let headers = explicitHeaders;
  let discovered: ReadonlySet<string> | undefined;
  if (header && headers !== undefined) yield headers;
  for await (const object of objects) {
    if (headers === undefined) {
      headers = Object.keys(object);
      discovered = new Set(headers);
      if (header) yield headers;
    }
    if (discovered) checkObjectKeys(object, discovered);
    yield objectCells(object, headers);
  }
}

const checkObjectKeys = (object: object, headers: ReadonlySet<string>): void => {
  const unknownKey = Object.keys(object).find((key) => !headers.has(key));
  if (unknownKey === undefined) return;
  throw new CsvRangeError(
    'ERR_CSV_INVALID_VALUE',
    `Object key "${unknownKey}" is missing from the first object; list every column in headers`,
    { path: 'headers' },
  );
};

const objectCells = (object: object, headers: readonly string[]): unknown[] =>
  headers.map((name) => objectProperty(object, name) ?? '');

/** Reads class getters too, but never the methods that every object inherits. */
const objectProperty = (object: object, name: string): unknown =>
  Object.hasOwn(object, name) || !(name in Object.prototype)
    ? (object as Record<string, unknown>)[name]
    : undefined;
