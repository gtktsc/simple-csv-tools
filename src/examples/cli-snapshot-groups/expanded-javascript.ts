import type { CliSnapshotExample } from '@csv-types/examples';

type Dataset = { readonly id: string; readonly path: string };
type Operation = { readonly id: string; readonly expression: string };
type Mode = {
  readonly id: string;
  readonly args: (path: string) => string[];
  readonly rows: string;
  readonly operations: readonly Operation[];
};

const datasets: readonly Dataset[] = [
  { id: 'entities', path: 'tests/fixtures/snapshot_entities.csv' },
  { id: 'metrics', path: 'tests/fixtures/snapshot_metrics.csv' },
  { id: 'labels', path: 'tests/fixtures/snapshot_labels.csv' },
  { id: 'events', path: 'tests/fixtures/snapshot_events.csv' },
];
const objectOperations: readonly Operation[] = [
  { id: 'row count', expression: 'rows.length' },
  { id: 'first row', expression: 'rows[0]' },
  { id: 'last row', expression: 'rows.at(-1)' },
  { id: 'first two rows', expression: 'rows.slice(0, 2)' },
  { id: 'row keys', expression: 'rows.map((row) => Object.keys(row))' },
  { id: 'row values', expression: 'rows.map((row) => Object.values(row))' },
  { id: 'row entries', expression: 'rows.map((row) => Object.entries(row))' },
  { id: 'serialized rows', expression: 'JSON.stringify(rows)' },
  { id: 'serialized first row', expression: 'JSON.stringify(rows[0])' },
  { id: 'first row keys', expression: 'Object.keys(rows[0] ?? {})' },
  { id: 'first row values', expression: 'Object.values(rows[0] ?? {})' },
  { id: 'first row entries', expression: 'Object.entries(rows[0] ?? {})' },
  { id: 'row widths', expression: 'rows.map((row) => Object.keys(row).length)' },
  {
    id: 'consistent row widths',
    expression:
      'rows.every((row) => Object.keys(row).length === Object.keys(rows[0] ?? {}).length)',
  },
  { id: 'all column names', expression: '[...new Set(rows.flatMap((row) => Object.keys(row)))]' },
  {
    id: 'sorted column names',
    expression: '[...new Set(rows.flatMap((row) => Object.keys(row)))].sort()',
  },
  { id: 'cell count', expression: 'rows.flatMap((row) => Object.values(row)).length' },
  { id: 'all cell values', expression: 'rows.flatMap((row) => Object.values(row))' },
  {
    id: 'unique cell values',
    expression: '[...new Set(rows.flatMap((row) => Object.values(row)))]',
  },
  {
    id: 'nonempty cell count',
    expression: "rows.flatMap((row) => Object.values(row)).filter((value) => value !== '').length",
  },
  {
    id: 'empty cell count',
    expression: "rows.flatMap((row) => Object.values(row)).filter((value) => value === '').length",
  },
  {
    id: 'null cell count',
    expression:
      'rows.flatMap((row) => Object.values(row)).filter((value) => value === null).length',
  },
  {
    id: 'cell value types',
    expression:
      '[...new Set(rows.flatMap((row) => Object.values(row)).map((value) => typeof value))]',
  },
  { id: 'serialized row lengths', expression: 'rows.map((row) => JSON.stringify(row).length)' },
  { id: 'first column name', expression: 'Object.keys(rows[0] ?? {})[0]' },
  { id: 'last column name', expression: 'Object.keys(rows[0] ?? {}).at(-1)' },
  { id: 'first column values', expression: 'rows.map((row) => Object.values(row)[0])' },
  { id: 'last column values', expression: 'rows.map((row) => Object.values(row).at(-1))' },
  {
    id: 'first row with empty cell',
    expression: "rows.find((row) => Object.values(row).includes(''))",
  },
  {
    id: 'first empty row index',
    expression: "rows.findIndex((row) => Object.values(row).includes(''))",
  },
  { id: 'has empty cell', expression: "rows.some((row) => Object.values(row).includes(''))" },
  {
    id: 'all rows are objects',
    expression: "rows.every((row) => typeof row === 'object' && row !== null)",
  },
  { id: 'reduced row count', expression: 'rows.reduce((count) => count + 1, 0)' },
  {
    id: 'reduced cell count',
    expression: 'rows.reduce((count, row) => count + Object.keys(row).length, 0)',
  },
  {
    id: 'reduced empty count',
    expression:
      "rows.reduce((count, row) => count + Object.values(row).filter((value) => value === '').length, 0)",
  },
  { id: 'cloned rows', expression: 'structuredClone(rows)' },
  { id: 'reversed rows', expression: 'rows.toReversed()' },
  {
    id: 'sorted object entries',
    expression: 'rows.map((row) => Object.fromEntries(Object.entries(row).sort()))',
  },
  { id: 'flattened entries', expression: 'rows.flatMap((row) => Object.entries(row))' },
  {
    id: 'owns first column',
    expression: "Object.hasOwn(rows[0] ?? {}, Object.keys(rows[0] ?? {})[0] ?? '')",
  },
  {
    id: 'enumerable first column',
    expression:
      "Object.getOwnPropertyDescriptor(rows[0] ?? {}, Object.keys(rows[0] ?? {})[0] ?? '')?.enumerable",
  },
  {
    id: 'plain object rows',
    expression: 'rows.every((row) => Object.getPrototypeOf(row) === Object.prototype)',
  },
];
const arrayOperations: readonly Operation[] = [
  { id: 'row count', expression: 'rows.length' },
  { id: 'first row', expression: 'rows[0]' },
  { id: 'last row', expression: 'rows.at(-1)' },
  { id: 'first two rows', expression: 'rows.slice(0, 2)' },
  { id: 'serialized rows', expression: 'JSON.stringify(rows)' },
  { id: 'serialized first row', expression: 'JSON.stringify(rows[0])' },
  { id: 'row widths', expression: 'rows.map((row) => row.length)' },
  {
    id: 'consistent row widths',
    expression: 'rows.every((row) => row.length === (rows[0]?.length ?? 0))',
  },
  { id: 'cell count', expression: 'rows.flat().length' },
  { id: 'all cell values', expression: 'rows.flat()' },
  { id: 'unique cell values', expression: '[...new Set(rows.flat())]' },
  { id: 'nonempty cell count', expression: "rows.flat().filter((value) => value !== '').length" },
  { id: 'empty cell count', expression: "rows.flat().filter((value) => value === '').length" },
  { id: 'cell value types', expression: '[...new Set(rows.flat().map((value) => typeof value))]' },
  { id: 'first column values', expression: 'rows.map((row) => row[0])' },
  { id: 'last column values', expression: 'rows.map((row) => row.at(-1))' },
  { id: 'header row', expression: '[...(rows[0] ?? [])]' },
  { id: 'data rows', expression: 'rows.slice(1)' },
  { id: 'header width', expression: 'rows[0]?.length ?? 0' },
  { id: 'data row count', expression: 'Math.max(0, rows.length - 1)' },
  { id: 'first data row', expression: 'rows[1]' },
  { id: 'last data row', expression: 'rows.slice(1).at(-1)' },
  { id: 'joined rows', expression: "rows.map((row) => row.join('|'))" },
  { id: 'serialized row lengths', expression: 'rows.map((row) => JSON.stringify(row).length)' },
  { id: 'first row with empty cell', expression: "rows.find((row) => row.includes(''))" },
  { id: 'first empty row index', expression: "rows.findIndex((row) => row.includes(''))" },
  { id: 'has empty cell', expression: "rows.some((row) => row.includes(''))" },
  { id: 'all rows are arrays', expression: 'rows.every(Array.isArray)' },
  { id: 'reduced row count', expression: 'rows.reduce((count) => count + 1, 0)' },
  { id: 'reduced cell count', expression: 'rows.reduce((count, row) => count + row.length, 0)' },
  {
    id: 'reduced empty count',
    expression:
      "rows.reduce((count, row) => count + row.filter((value) => value === '').length, 0)",
  },
  { id: 'cloned rows', expression: 'structuredClone(rows)' },
  { id: 'reversed rows', expression: 'rows.toReversed()' },
  { id: 'reversed cells', expression: 'rows.map((row) => row.toReversed())' },
  { id: 'sorted row copies', expression: 'rows.map((row) => row.toSorted())' },
  {
    id: 'flattened indexed cells',
    expression:
      'rows.flatMap((row, rowIndex) => row.map((value, columnIndex) => [rowIndex, columnIndex, value]))',
  },
  { id: 'first cell', expression: 'rows[0]?.[0]' },
  { id: 'last cell', expression: 'rows.at(-1)?.at(-1)' },
  { id: 'contains header name', expression: "rows[0]?.includes('name') ?? false" },
  { id: 'maximum row width', expression: 'Math.max(0, ...rows.map((row) => row.length))' },
  {
    id: 'minimum row width',
    expression: 'rows.length === 0 ? 0 : Math.min(...rows.map((row) => row.length))',
  },
  {
    id: 'total text length',
    expression: 'rows.flat().reduce((total, value) => total + String(value).length, 0)',
  },
];
const modes: readonly Mode[] = [
  {
    id: 'dictionary',
    args: (path) => ['--dict', path],
    rows: '[...reader]',
    operations: objectOperations,
  },
  { id: 'raw', args: (path) => [path], rows: '[...reader]', operations: arrayOperations },
  {
    id: 'typed',
    args: (path) => ['--typed', path],
    rows: 'table.rows',
    operations: objectOperations,
  },
];
const evaluateAtEof = (rows: string, expression: string): string =>
  `(() => { const rows = ${rows}; return ${expression}; })()\n`;

/** JavaScript REPL matrix covering objects, arrays, tables, and EOF shutdown. */
export const expandedJavascriptSnapshotExamples: readonly CliSnapshotExample[] = datasets.flatMap(
  (dataset) =>
    modes.flatMap((mode) =>
      mode.operations.map((operation) => ({
        command: 'simple-csv-js',
        title: `javascript ${dataset.id} ${mode.id} ${operation.id}`,
        args: mode.args(dataset.path),
        stdin: evaluateAtEof(mode.rows, operation.expression),
        coverage: {
          dataset: `javascript-${dataset.id}-${mode.id}`,
          inputKinds: ['file', 'interactive'],
          dataTypes: ['text'],
        },
      })),
    ),
);
