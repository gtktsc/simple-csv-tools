import { describe, expect, it } from 'vitest';

import {
  CsvRangeError,
  dedupeRows,
  diffCsvTables,
  renameColumns,
  sortRows,
  summarizeCsv,
  transposeTable,
} from '../../src/index.js';

describe('dedupeRows', () => {
  const table = {
    headers: ['id', 'city'],
    rows: [['1', 'Rome'], ['2', 'Oslo'], ['1', 'Rome'], ['1', 'Paris'], ['3'], ['3', '']],
  };

  it('compares whole rows by default', () => {
    expect(dedupeRows(table).rows).toEqual([['1', 'Rome'], ['2', 'Oslo'], ['1', 'Paris'], ['3']]);
  });

  it('compares chosen columns and keeps the first or the last row', () => {
    expect(dedupeRows(table, { columns: ['id'] }).rows).toEqual([
      ['1', 'Rome'],
      ['2', 'Oslo'],
      ['3'],
    ]);
    expect(dedupeRows(table, { columns: [0], keep: 'last' }).rows).toEqual([
      ['2', 'Oslo'],
      ['1', 'Paris'],
      ['3', ''],
    ]);
    expect(() => dedupeRows(table, { columns: ['zip'] })).toThrow('Unknown CSV column: zip');
    expect(() => dedupeRows(table, { columns: [] })).toThrow('Name at least one column');
    expect(() => dedupeRows({ headers: ['id'], rows: [['1', 'x']] })).toThrow(CsvRangeError);
  });

  it('keeps cell boundaries apart', () => {
    const rows = [
      ['a,b', 'c'],
      ['a', 'b,c'],
    ];
    expect(dedupeRows({ headers: ['x', 'y'], rows }).rows).toEqual(rows);
  });
});

describe('diffCsvTables', () => {
  const before = {
    headers: ['id', 'price', 'old'],
    rows: [
      ['1', '10', 'x'],
      ['2', '20', 'x'],
      ['3', '30'],
    ],
  };
  const after = {
    headers: ['price', 'id', 'new'],
    rows: [
      ['35', '3', 'y'],
      ['10', '1', 'y'],
      ['40', '4', 'y'],
    ],
  };

  it('compares shared columns by key', () => {
    expect(diffCsvTables(before, after, { key: 'id' })).toEqual({
      keyColumns: ['id'],
      addedColumns: ['new'],
      removedColumns: ['old'],
      added: { headers: after.headers, rows: [['40', '4', 'y']] },
      removed: { headers: before.headers, rows: [['2', '20', 'x']] },
      changed: [{ key: ['3'], column: 'price', before: '30', after: '35' }],
    });
  });

  it('accepts several key columns', () => {
    const diff = diffCsvTables(
      { headers: ['a', 'b', 'c'], rows: [['1', '1', 'x']] },
      { headers: ['a', 'b', 'c'], rows: [['1', '1', 'y']] },
      { key: ['a', 1] },
    );
    expect(diff.changed).toEqual([{ key: ['1', '1'], column: 'c', before: 'x', after: 'y' }]);
  });

  it('counts whole rows without a key', () => {
    const headers = ['a', 'b'];
    const diff = diffCsvTables(
      {
        headers,
        rows: [
          ['1', 'x'],
          ['1', 'x'],
          ['2', 'x'],
        ],
      },
      {
        headers: ['b', 'a'],
        rows: [
          ['x', '1'],
          ['y', '3'],
          ['y', '3'],
        ],
      },
    );
    expect(diff.removed.rows).toEqual([
      ['1', 'x'],
      ['2', 'x'],
    ]);
    expect(diff.added.rows).toEqual([
      ['y', '3'],
      ['y', '3'],
    ]);
    expect(diff.changed).toEqual([]);
  });

  it('rejects input it cannot compare', () => {
    expect(() => diffCsvTables(before, after)).toThrow('name the key columns');
    expect(() => diffCsvTables(before, after, { key: 'old' })).toThrow('Unknown CSV column: old');
    expect(() => diffCsvTables({ headers: ['a', 'a'], rows: [] }, before, { key: 'a' })).toThrow(
      'The first table repeats the column: a',
    );
    expect(() =>
      diffCsvTables(before, { headers: ['id'], rows: [['7'], ['7']] }, { key: 'id' }),
    ).toThrow('The second table repeats the key: 7');
  });
});

describe('sortRows', () => {
  const sorted = (values: string[], direction?: 'ascending' | 'descending'): string[] =>
    sortRows(
      { headers: ['v'], rows: values.map((value) => [value]) },
      { column: 'v', direction, numeric: true },
    ).rows.map(([value]) => value);

  it('puts numbers before text and empty cells last in both directions', () => {
    const values = ['', 'n/a', '10', '-2', 'abc', '9', ' 1 '];
    expect(sorted(values)).toEqual(['-2', ' 1 ', '9', '10', 'abc', 'n/a', '']);
    expect(sorted(values, 'descending')).toEqual(['10', '9', ' 1 ', '-2', 'n/a', 'abc', '']);
  });

  it('uses later rules for ties', () => {
    const table = {
      headers: ['city', 'size'],
      rows: [
        ['Oslo', '9'],
        ['Rome', '2'],
        ['Oslo', '10'],
        ['Oslo', '9'],
      ],
    };
    expect(
      sortRows(table, [
        { column: 'city', direction: 'descending' },
        { column: 'size', numeric: true },
      ]).rows,
    ).toEqual([
      ['Rome', '2'],
      ['Oslo', '9'],
      ['Oslo', '9'],
      ['Oslo', '10'],
    ]);
    expect(sortRows(table, []).rows).toEqual(table.rows);
  });
});

describe('column helpers', () => {
  it('renames columns and rejects clashes', () => {
    const table = { headers: ['a', 'b'], rows: [['1', '2']] };
    expect(renameColumns(table, { a: 'b', b: 'a' })).toEqual({
      headers: ['b', 'a'],
      rows: [['1', '2']],
    });
    expect(() => renameColumns(table, { a: 'b' })).toThrow('CSV column already exists: b');
    expect(() => renameColumns(table, { c: 'd' })).toThrow('Unknown CSV column: c');
  });

  it('transposes a table', () => {
    const table = {
      headers: ['name', 'Ada', 'Alan'],
      rows: [
        ['age', '36'],
        ['city', 'London', 'Wilmslow'],
      ],
    };
    expect(transposeTable(table)).toEqual({
      headers: ['name', 'age', 'city'],
      rows: [
        ['Ada', '36', 'London'],
        ['Alan', '', 'Wilmslow'],
      ],
    });
    expect(transposeTable({ headers: [], rows: [] })).toEqual({ headers: [], rows: [] });
  });

  it('summarizes integers mixed with decimals as numbers', () => {
    const [mixed, hex, text, empty, padded, huge] = summarizeCsv({
      headers: ['mixed', 'hex', 'text', 'empty', 'padded', 'huge'],
      rows: [
        ['1', '0x10', '1', '', ' 10 ', '1e999'],
        ['2.5', '0x20', 'x', '', '20', '1'],
      ],
    });
    expect(mixed).toMatchObject({ kind: 'number', mean: 1.75 });
    expect(hex.kind).toBe('text');
    expect(hex).not.toHaveProperty('mean');
    expect(text.kind).toBe('text');
    expect(empty.kind).toBe('empty');
    expect(padded).toMatchObject({ kind: 'text', mean: 15 });
    expect(huge).not.toHaveProperty('mean');
  });
});
