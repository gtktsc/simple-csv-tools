import { describe, expect, it } from 'vitest';

import {
  cleanRows,
  filterRows,
  inferCsvValue,
  joinCsvTables,
  selectColumns,
  sortRows,
  stackCsvTables,
  summarizeCsv,
} from '../../src/index.js';

const people = {
  headers: ['id', 'name', 'score'],
  rows: [
    ['2', 'Grace', '9'],
    ['1', 'Ada', '10'],
  ],
};

describe('public transform services', () => {
  it('selects, filters, cleans, and sorts without mutation', () => {
    expect(selectColumns(people, ['name', 2])).toEqual({
      headers: ['name', 'score'],
      rows: [
        ['Grace', '9'],
        ['Ada', '10'],
      ],
    });
    expect(filterRows(people, (row) => Number(row[2]) >= 10).rows).toEqual([['1', 'Ada', '10']]);
    expect(cleanRows([[' a '], ['b', 'c']], { trim: true })).toEqual([
      ['a', ''],
      ['b', 'c'],
    ]);
    expect(sortRows(people, { column: 'score', numeric: true }).rows[0]?.[1]).toBe('Grace');
    expect(people.rows[0]).toEqual(['2', 'Grace', '9']);
  });

  it('joins and stacks explicit table contracts', () => {
    const teams = { headers: ['id', 'team'], rows: [['1', 'core']] };
    expect(joinCsvTables(people, teams, { leftKey: 'id', kind: 'left' })).toEqual({
      headers: ['id', 'name', 'score', 'team'],
      rows: [
        ['2', 'Grace', '9', ''],
        ['1', 'Ada', '10', 'core'],
      ],
    });
    expect(
      stackCsvTables([people, { headers: ['id', 'team'], rows: [['3', 'docs']] }], {
        mode: 'union',
      }),
    ).toEqual({
      headers: ['id', 'name', 'score', 'team'],
      rows: [
        ['2', 'Grace', '9', ''],
        ['1', 'Ada', '10', ''],
        ['3', '', '', 'docs'],
      ],
    });
  });

  it('infers values and summarizes columns', () => {
    expect(['', 'true', '12', '1.5', '2026-07-22', 'Ada'].map(inferCsvValue)).toEqual([
      'empty',
      'boolean',
      'integer',
      'number',
      'date',
      'text',
    ]);
    expect(summarizeCsv(people)[2]).toEqual({
      column: 'score',
      count: 2,
      distinct: 2,
      empty: 0,
      kind: 'integer',
      mean: 9.5,
    });
  });

  it('validates column and cleaning ranges', () => {
    expect(() => selectColumns(people, ['missing'])).toThrow('Unknown CSV column');
    expect(() => selectColumns(people, [-1])).toThrow('Unknown CSV column');
    expect(() => selectColumns(people, [1.5])).toThrow('Unknown CSV column');
    expect(() => cleanRows([['a']], { width: -1 })).toThrow('non-negative integer');
    expect(() => cleanRows([['a']], { width: 1.5 })).toThrow('non-negative integer');
    expect(cleanRows([['a', 'b'], []], { width: 1, fill: 'x' })).toEqual([['a'], ['x']]);
  });

  it('covers inner, right, full, duplicate, and duplicate-key joins', () => {
    const left = {
      headers: ['left_id', 'name'],
      rows: [
        ['1', 'one'],
        ['2', 'two'],
      ],
    };
    const right = {
      headers: ['right_id', 'value'],
      rows: [
        ['1', 'a'],
        ['1', 'b'],
        ['3', 'c'],
      ],
    };
    expect(
      joinCsvTables(left, right, { leftKey: 'left_id', rightKey: 'right_id', kind: 'inner' }).rows,
    ).toEqual([
      ['1', 'one', 'a'],
      ['1', 'one', 'b'],
    ]);
    expect(
      joinCsvTables(left, right, { leftKey: 'left_id', rightKey: 'right_id', kind: 'right' }).rows,
    ).toEqual([
      ['1', 'one', 'a'],
      ['1', 'one', 'b'],
      ['3', '', 'c'],
    ]);
    expect(
      joinCsvTables(left, right, { leftKey: 'left_id', rightKey: 'right_id', kind: 'full' }).rows,
    ).toHaveLength(4);
    expect(() =>
      joinCsvTables(
        left,
        { headers: ['right_id', 'name'], rows: [['1', 'duplicate']] },
        { leftKey: 'left_id', rightKey: 'right_id' },
      ),
    ).toThrow('Duplicate joined column');
  });

  it('handles empty, strict, union, and mismatched stacks', () => {
    expect(stackCsvTables([])).toEqual({ headers: [], rows: [] });
    expect(stackCsvTables([people])).toEqual(people);
    expect(() =>
      stackCsvTables([people, { headers: ['id'], rows: [['3']] }], { mode: 'strict' }),
    ).toThrow('headers must match');
    expect(
      stackCsvTables(
        [
          { headers: ['a'], rows: [['1']] },
          { headers: ['b'], rows: [['2']] },
        ],
        { mode: 'union' },
      ),
    ).toEqual({
      headers: ['a', 'b'],
      rows: [
        ['1', ''],
        ['', '2'],
      ],
    });
  });

  it('sorts descending, stably, and falls back from non-finite numeric values', () => {
    const table = {
      headers: ['value', 'id'],
      rows: [
        ['2', 'first'],
        ['2', 'second'],
        ['10', 'third'],
      ],
    };
    expect(sortRows(table, { column: 0, numeric: true, direction: 'descending' }).rows).toEqual([
      ['10', 'third'],
      ['2', 'first'],
      ['2', 'second'],
    ]);
    expect(
      sortRows(
        { headers: ['value'], rows: [['Infinity'], ['2'], ['NaN']] },
        { column: 'value', numeric: true },
      ).rows,
    ).toEqual([['2'], ['Infinity'], ['NaN']]);
    expect(
      sortRows({ headers: ['value'], rows: [['b'], ['a']] }, { column: 'value', numeric: false })
        .rows,
    ).toEqual([['a'], ['b']]);
  });

  it('fills ragged selections, joins missing keys, and summarizes missing cells', () => {
    expect(
      selectColumns({ headers: ['id', 'value'], rows: [['1']] }, ['id', 'value']).rows,
    ).toEqual([['1', '']]);
    expect(
      joinCsvTables(
        { headers: ['id', 'left'], rows: [['']] },
        { headers: ['id', 'right'], rows: [[], ['1', 'one']] },
        { leftKey: 'id', kind: 'full' },
      ).rows,
    ).toEqual([
      ['', '', ''],
      ['1', '', 'one'],
    ]);
    expect(summarizeCsv({ headers: ['value'], rows: [[]] })).toEqual([
      { column: 'value', count: 1, empty: 1, distinct: 1, kind: 'empty' },
    ]);
    expect(
      sortRows({ headers: ['id', 'value'], rows: [['1'], ['2', 'a']] }, { column: 'value' }).rows,
    ).toEqual([['1'], ['2', 'a']]);
  });

  it('infers signed, exponential, invalid-date, and mixed summary values', () => {
    expect(
      ['FALSE', '-2', '+.5e-2', '2024-02-30', '2024-01-01T01:00:00Z'].map(inferCsvValue),
    ).toEqual(['boolean', 'integer', 'number', 'text', 'date']);
    expect(
      summarizeCsv({
        headers: ['mixed', 'empty', 'numeric'],
        rows: [
          ['1', '', '1'],
          ['x', '', ''],
          ['', '', '3'],
        ],
      }),
    ).toEqual([
      { column: 'mixed', count: 3, empty: 1, distinct: 3, kind: 'text' },
      { column: 'empty', count: 3, empty: 3, distinct: 1, kind: 'empty' },
      { column: 'numeric', count: 3, empty: 1, distinct: 3, kind: 'integer', mean: 2 },
    ]);
  });
});
