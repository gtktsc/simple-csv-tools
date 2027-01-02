import { describe, expect, it } from 'vitest';

import { CleanupError, joinRows, RowChecker } from '../../src/api/cleanup.js';

describe('joinRows', () => {
  it('ports tests/test_cleanup.py::TestCleanup::test_fix_rows', () => {
    const start = [['1', '2', '3'], [''], ['abc'], ['4', '5']];

    const fixed = joinRows(start, ' ');

    expect(fixed).toHaveLength(4);
    expect(fixed[0]).toBe(start[0]?.[0]);
    expect(fixed[1]).toBe(start[0]?.[1]);
    expect(fixed[2]).toBe(
      [start[0]?.at(-1), start[1]?.[0], start[2]?.[0], start[3]?.[0]].join(' '),
    );
    expect(fixed[3]).toBe(start[3]?.[1]);
  });

  it('ports tests/test_cleanup.py::TestCleanup::test_real_world_join_fail', () => {
    const start = [
      ['168772', '1102', '$0.23 TO $0.72', 'HOUR', '1.5%'],
      ['GROSS', '1.5% '],
      ['GROSS', '430938'],
    ];

    const fixed = joinRows(start, ' ');

    expect(fixed).toEqual([
      '168772',
      '1102',
      '$0.23 TO $0.72',
      'HOUR',
      '1.5% GROSS',
      '1.5%  GROSS',
      '430938',
    ]);
  });

  it('does not mutate source rows', () => {
    const rows = [['a', 'b'], [], ['c', 'd']];

    expect(joinRows(rows, '\n')).toEqual(['a', 'b\n\nc', 'd']);
    expect(rows).toEqual([['a', 'b'], [], ['c', 'd']]);
  });

  it('rejects an empty row sequence like upstream', () => {
    expect(() => joinRows([], ' ')).toThrow(RangeError);
  });

  it('joins onto an empty first row', () => {
    expect(joinRows([[], ['value']], ' ')).toEqual([' value']);
  });
});

describe('CleanupError', () => {
  it('retains line, row, and upstream message fields', () => {
    const error = new CleanupError(3, ['short'], 'Expected 2 columns, found 1 columns');

    expect(error).toEqual({
      lineNumber: 3,
      row: ['short'],
      msg: 'Expected 2 columns, found 1 columns',
    });
    expect(error.message).toBe(error.msg);
  });
});

describe('RowChecker', () => {
  it('consumes and normalizes the header', () => {
    const checker = new RowChecker(
      [
        ['  first\t name ', 'second\nname'],
        ['Ada', 'Lovelace'],
      ],
      { headerNormalizeSpace: true },
    );

    expect(checker.columnNames).toEqual(['first name', 'second name']);
    expect([...checker.checkedRows()]).toEqual([['Ada', 'Lovelace']]);
    expect(checker.errors).toEqual([]);
  });

  it('normalizes headers by collapsing whitespace runs', () => {
    const checker = new RowChecker(
      [['\u0085first\u001c\u001fname\u0085', 'keep\uFEFFmark', '\u001c\u0085']],
      { headerNormalizeSpace: true },
    );

    expect(checker.columnNames).toEqual(['first name', 'keep\uFEFFmark', '']);
  });

  it('records length errors and can omit malformed rows', () => {
    const checker = new RowChecker([['a', 'b'], ['1'], ['2', '3', '4'], ['5', '6']], {
      lengthMismatch: true,
      omitErrorRows: true,
      lineNumbers: [7, 9, 10],
    });

    expect([...checker.checkedRows()]).toEqual([['5', '6']]);
    expect(checker.errors).toEqual([
      new CleanupError(7, ['1'], 'Expected 2 columns, found 1 columns'),
      new CleanupError(9, ['2', '3', '4'], 'Expected 2 columns, found 3 columns'),
    ]);
  });

  it('fills short rows before length and empty-column checks', () => {
    const checker = new RowChecker([['a', 'b', 'c'], ['1'], ['2', '3', '4', '5']], {
      lengthMismatch: true,
      emptyColumns: true,
      fillShortRows: true,
      fillValue: 'missing',
    });

    expect([...checker.checkedRows()]).toEqual([
      ['1', 'missing', 'missing'],
      ['2', '3', '4', '5'],
    ]);
    expect(checker.errors).toEqual([
      new CleanupError(2, ['2', '3', '4', '5'], 'Expected 3 columns, found 4 columns'),
    ]);
  });

  it('keeps the default missing-cell sentinel distinct from an explicit blank', () => {
    const checker = new RowChecker([['a', 'b'], ['1'], ['2']], {
      emptyColumns: true,
      fillShortRows: true,
    });

    expect([...checker.checkedRows()]).toEqual([
      ['1', null],
      ['2', null],
    ]);
    expect(checker.errors).toEqual([]);
  });

  it('joins consecutive short rows without crossing a valid row', () => {
    const checker = new RowChecker(
      [['a', 'b', 'c'], ['1', '2'], ['3', '4'], ['valid', 'row', 'here'], ['orphan']],
      { joinShortRows: true, separator: ' ' },
    );

    expect([...checker.checkedRows()]).toEqual([
      ['1', '2'],
      ['1', '2 3', '4'],
      ['valid', 'row', 'here'],
      ['orphan'],
    ]);
  });

  it('keeps searching after an overlong join candidate', () => {
    const checker = new RowChecker(
      [
        ['a', 'b', 'c', 'd'],
        ['old', 'x', 'y'],
        ['new', 'a', 'b'],
        ['tail', 'z'],
      ],
      { joinShortRows: true, separator: ' ' },
    );

    expect([...checker.checkedRows()]).toEqual([
      ['old', 'x', 'y'],
      ['new', 'a', 'b'],
      ['new', 'a', 'b tail', 'z'],
    ]);
  });

  it('joins short rows together with a length check', () => {
    const checker = new RowChecker(
      [
        ['a', 'b', 'c'],
        ['1', '2'],
        ['3', '4'],
      ],
      { joinShortRows: true, lengthMismatch: true, separator: ' ' },
    );

    expect([...checker.checkedRows()]).toEqual([
      ['1', '2'],
      ['1', '2 3', '4'],
    ]);
    expect(checker.errors).toEqual([]);
  });

  it('stops retrying while joined rows remain too short', () => {
    const checker = new RowChecker([['a', 'b', 'c'], ['1'], ['2']], { joinShortRows: true });

    expect([...checker.checkedRows()]).toEqual([['1'], ['2']]);
  });

  it('reports entirely empty columns using one-based positions', () => {
    const checker = new RowChecker([['id', 'empty', "also'empty"], ['1', '', ''], ['2']], {
      emptyColumns: true,
    });

    expect([...checker.checkedRows()]).toEqual([['1', '', ''], ['2']]);
    expect(checker.errors).toEqual([
      new CleanupError(
        1,
        ['', '', ''],
        "Empty columns named 'empty', \"also'empty\"! Try: simple-csv-cut -C 2,3",
      ),
    ]);
  });

  it('escapes nonprintable empty-column names', () => {
    const checker = new RowChecker(
      [
        ['id', '\uFEFF', '\u001f'],
        ['1', '', ''],
      ],
      { emptyColumns: true },
    );

    expect([...checker.checkedRows()]).toHaveLength(1);
    expect(checker.errors[0]?.msg).toBe(
      "Empty columns named '\\ufeff', '\\x1f'! Try: simple-csv-cut -C 2,3",
    );
  });

  it('uses zero-based positions and suppresses empty-column errors without data', () => {
    const checker = new RowChecker([['id', 'empty']], {
      emptyColumns: true,
      zeroBased: true,
    });

    expect([...checker.checkedRows()]).toEqual([]);
    expect(checker.errors).toEqual([]);
  });

  it('uses zero-based positions when reporting empty columns', () => {
    const checker = new RowChecker(
      [
        ['id', 'empty'],
        ['1', ''],
        ['2', ''],
      ],
      { emptyColumns: true, zeroBased: true },
    );

    expect([...checker.checkedRows()]).toHaveLength(2);
    expect(checker.errors[0]?.msg).toBe("Empty columns named 'empty'! Try: simple-csv-cut -C 1");
  });

  it('falls back to row positions when supplied line numbers end', () => {
    const checker = new RowChecker([['a', 'b'], ['1'], ['2']], {
      lengthMismatch: true,
      lineNumbers: [99],
    });

    expect([...checker.checkedRows()]).toEqual([['1'], ['2']]);
    expect(checker.errors.map((error) => error.lineNumber)).toEqual([99, 2]);
  });

  it('accepts an empty reader', () => {
    const checker = new RowChecker([]);

    expect(checker.columnNames).toEqual([]);
    expect([...checker.checkedRows()]).toEqual([]);
  });
});
