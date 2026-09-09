import { describe, expect, it } from 'vitest';

import {
  ColumnIdentifierError,
  type FilteringCSVPattern,
  type FilteringCSVPatternKey,
  FilteringCSVReader,
  rowMatchesPatterns,
} from '../../src/api/grep.js';

const tab1 = [
  ['id', 'name', 'i_work_here'],
  ['1', 'Chicago Reader', 'first'],
  ['2', 'Chicago Sun-Times', 'only'],
  ['3', 'Chicago Tribune', 'only'],
  ['1', 'Chicago Reader', 'second'],
];

const tab2 = [
  ['id', 'age', 'i_work_here'],
  ['1', 'first', '0'],
  ['4', 'only', '0'],
  ['1', 'second', '0'],
  ['2', 'only', '0', '0'],
];

const keyedPatterns = (
  entries: ReadonlyArray<readonly [FilteringCSVPatternKey, FilteringCSVPattern]>,
): ReadonlyMap<FilteringCSVPatternKey, FilteringCSVPattern> => {
  return new Map(entries);
};

describe('FilteringCSVReader', () => {
  it('tests/test_grep.py::TestGrep::test_pattern', () => {
    const reader = new FilteringCSVReader(tab1, ['1']);

    expect([...reader]).toEqual([tab1[0], tab1[1], tab1[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_no_header', () => {
    const reader = new FilteringCSVReader(tab1, keyedPatterns([[2, 'only']]), { header: false });

    expect([...reader]).toEqual([tab1[2], tab1[3]]);
  });

  it('tests/test_grep.py::TestGrep::test_regex', () => {
    const reader = new FilteringCSVReader(tab1, keyedPatterns([[1, /.*(Reader|Tribune).*/]]));

    expect([...reader]).toEqual([tab1[0], tab1[1], tab1[3], tab1[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_inverse', () => {
    const reader = new FilteringCSVReader(tab2, ['1'], { inverse: true });

    expect([...reader]).toEqual([tab2[0], tab2[2], tab2[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_column_names_in_patterns', () => {
    const reader = new FilteringCSVReader(tab2, keyedPatterns([['age', 'only']]));

    expect([...reader]).toEqual([tab2[0], tab2[2], tab2[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_mixed_indices_and_column_names_in_patterns', () => {
    const reader = new FilteringCSVReader(
      tab2,
      keyedPatterns([
        ['age', 'only'],
        [0, '2'],
      ]),
    );

    expect([...reader]).toEqual([tab2[0], tab2[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_duplicate_column_ids_in_patterns', () => {
    expect(
      () =>
        new FilteringCSVReader(
          tab2,
          keyedPatterns([
            ['age', 'only'],
            [1, 'second'],
          ]),
        ),
    ).toThrow(new ColumnIdentifierError('Column age has index 1 which already has a pattern.'));
  });

  it('tests/test_grep.py::TestGrep::test_index_out_of_range', () => {
    const reader = new FilteringCSVReader(tab2, keyedPatterns([[3, '0']]));

    expect([...reader]).toEqual([tab2[0], tab2[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_any_match', () => {
    const reader = new FilteringCSVReader(
      tab2,
      keyedPatterns([
        ['age', 'only'],
        [0, '2'],
      ]),
      { anyMatch: true },
    );

    expect([...reader]).toEqual([tab2[0], tab2[2], tab2[4]]);
  });

  it('tests/test_grep.py::TestGrep::test_any_match_and_inverse', () => {
    const reader = new FilteringCSVReader(
      tab2,
      keyedPatterns([
        ['age', 'only'],
        [0, '2'],
      ]),
      { anyMatch: true, inverse: true },
    );

    expect([...reader]).toEqual([tab2[0], tab2[1], tab2[3]]);
  });

  it('tests/test_grep.py::TestGrep::test_multiline', () => {
    const table = [
      ['a', 'b'],
      ['1', 'foo\nbar'],
    ];
    const reader = new FilteringCSVReader(table, keyedPatterns([['b', /bar/]]));

    expect([...reader]).toEqual(table);
  });

  it('supports callable predicates and negative indices', () => {
    const seen: string[] = [];
    const reader = new FilteringCSVReader(
      tab1,
      keyedPatterns([
        [
          -1,
          (value) => {
            seen.push(value);
            return value === 'only';
          },
        ],
      ]),
      { header: false },
    );

    expect([...reader]).toEqual([tab1[2], tab1[3]]);
    expect(seen).toEqual(['i_work_here', 'first', 'only', 'only', 'second']);
  });

  it('rejects non-boolean predicate results at the typed API boundary', () => {
    const invalid = (() => []) as unknown as FilteringCSVPattern;
    const reader = new FilteringCSVReader(tab1, keyedPatterns([[0, invalid]]));

    expect(() => [...reader]).toThrow('FilteringCSVPredicate must return a boolean');
  });

  it('resets stateful regular expressions between rows', () => {
    const pattern = /Reader/g;
    const reader = new FilteringCSVReader(tab1, keyedPatterns([[1, pattern]]));

    expect([...reader]).toEqual([tab1[0], tab1[1], tab1[4]]);
    expect(pattern.lastIndex).toBe(0);
  });

  it('closes the wrapped iterator when consumers stop early', () => {
    let closed = false;
    function* rows(): Generator<string[]> {
      try {
        yield ['name'];
        yield ['Ada'];
      } finally {
        closed = true;
      }
    }

    const reader = new FilteringCSVReader(rows(), []);
    for (const row of reader) {
      expect(row).toEqual(['name']);
      break;
    }

    expect(closed).toBe(true);
    expect(reader.next()).toEqual({ done: true, value: undefined });
  });

  it('forwards thrown errors to the wrapped iterator', () => {
    const reason = new Error('stop');
    let closed = false;
    function* rows(): Generator<string[]> {
      try {
        yield ['name'];
        yield ['Ada'];
      } finally {
        closed = true;
      }
    }
    const reader = new FilteringCSVReader(rows(), []);

    expect(() => reader.throw(reason)).toThrow(reason);
    expect(closed).toBe(true);
    expect(reader.next()).toEqual({ done: true, value: undefined });
  });

  it('closes a source without throw support before forwarding an error', () => {
    const reason = new Error('stop');
    let returned = false;
    const rows: Iterable<string[]> = {
      [Symbol.iterator]: () => ({
        next: () => ({ done: false, value: ['name'] }),
        return: () => {
          returned = true;
          return { done: true, value: undefined };
        },
      }),
    };
    const reader = new FilteringCSVReader(rows, []);

    expect(() => reader.throw(reason)).toThrow(reason);
    expect(returned).toBe(true);
  });

  it('stays closed after return when the wrapped iterator has no return method', () => {
    const reader = new FilteringCSVReader(tab1, []);

    expect(reader.return()).toEqual({ done: true, value: undefined });
    expect(reader.next()).toEqual({ done: true, value: undefined });
  });

  it('implements empty-pattern all/any inverse truth tables', () => {
    expect(rowMatchesPatterns(['value'], [])).toBe(true);
    expect(rowMatchesPatterns(['value'], [], { inverse: true })).toBe(false);
    expect(rowMatchesPatterns(['value'], [], { anyMatch: true })).toBe(false);
    expect(rowMatchesPatterns(['value'], [], { anyMatch: true, inverse: true })).toBe(true);
  });

  it('handles empty readers, empty headers, and ignored null patterns', () => {
    expect([...new FilteringCSVReader([], ['x'])]).toEqual([]);
    expect([...new FilteringCSVReader([[]], keyedPatterns([[0, 'x']]))]).toEqual([]);
    expect([
      ...new FilteringCSVReader(
        tab1,
        new Map<FilteringCSVPatternKey, FilteringCSVPattern | null | undefined>([
          [0, null],
          [1, undefined],
        ]),
      ),
    ]).toEqual(tab1);
  });

  it.each<readonly [FilteringCSVPatternKey, string]>([
    ['missing', 'row indices must be integers'],
    [1.5, 'row indices must be integers'],
  ])('rejects unresolved or non-integer pattern key %s', (key, message) => {
    const reader = new FilteringCSVReader(tab1, keyedPatterns([[key, 'value']]));
    expect(() => [...reader]).toThrow(new TypeError(message));
  });
});
