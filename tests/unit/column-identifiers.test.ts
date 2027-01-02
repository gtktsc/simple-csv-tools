import { describe, expect, it } from 'vitest';

import { makeDefaultHeaders } from '@helpers/default-headers';
import {
  ColumnIdentifierError,
  matchColumnIdentifier,
  parseColumnIdentifiers,
  resolveColumnIds,
  splitColumnList,
} from '@services/columns';

describe('resolveColumnIds', () => {
  const headers = ['a', 'b', 'c', 'id', 'name'];

  it('resolves names', () => {
    expect(resolveColumnIds(headers, 'id,name')).toEqual([3, 4]);
  });

  it('resolves one-based indexes', () => {
    expect(resolveColumnIds(headers, '1,3')).toEqual([0, 2]);
  });

  it('resolves zero-based indexes', () => {
    expect(resolveColumnIds(headers, '0,2', { zero: true })).toEqual([0, 2]);
  });

  it('resolves ranges', () => {
    expect(resolveColumnIds(headers, '1,3-5')).toEqual([0, 2, 3, 4]);
  });

  it('throws on unknown columns', () => {
    expect(() => resolveColumnIds(headers, 'missing')).toThrow("Column 'missing' is invalid");
  });

  it('returns every column when no specification is provided', () => {
    expect(resolveColumnIds(headers, undefined)).toEqual([0, 1, 2, 3, 4]);
    expect(parseColumnIdentifiers(undefined, headers)).toEqual([0, 1, 2, 3, 4]);
    expect(parseColumnIdentifiers('1', [])).toEqual([]);
  });

  it('supports colon, open, signed, underscored, and descending ranges', () => {
    expect(resolveColumnIds(headers, ':3')).toEqual([0, 1, 2]);
    expect(resolveColumnIds(headers, '3:')).toEqual([2, 3, 4]);
    expect(resolveColumnIds(headers, '+1,2_0', { ignoreUnknown: true })).toEqual([0]);
    expect(resolveColumnIds(headers, '4:2')).toEqual([]);
    // A leading '-' becomes an open-start range after direct matching fails.
    expect(parseColumnIdentifiers('-1', headers)).toEqual([0]);
    expect(resolveColumnIds(headers, '-1')).toEqual([0]);
  });

  it('applies upstream exclusion semantics, including ignored unknown names', () => {
    expect(
      parseColumnIdentifiers(undefined, headers, {
        excludedColumns: 'missing,2-3',
      }),
    ).toEqual([0, 3, 4]);
    expect(
      parseColumnIdentifiers('1:5', headers, {
        excludedColumns: '3:',
      }),
    ).toEqual([0, 1, 4]);
  });

  it('rejects malformed named and numeric ranges', () => {
    for (const range of ['name:3', '1:end', '1:2:3']) {
      expect(() => resolveColumnIds(headers, range)).toThrow(
        'Invalid range %s. Ranges must be two integers separated by a - or : character.',
      );
    }
  });

  it('preserves one-based and out-of-range diagnostics', () => {
    expect(() => resolveColumnIds(headers, '0')).toThrow(
      'Column 0 is invalid. Columns are 1-based.',
    );
    expect(() => resolveColumnIds(headers, '6')).toThrow(
      "Column 6 is invalid. The last column is 'name' at index 5.",
    );
    expect(() => matchColumnIdentifier(headers, -1)).toThrow(
      'Column -1 is invalid. Columns are 1-based.',
    );
    expect(() => matchColumnIdentifier(headers, -1, { columnOffset: 0 })).toThrow(
      'Column -1 is invalid. Columns are 1-based.',
    );
    expect(() => matchColumnIdentifier(headers, 1, { columnOffset: 2 })).toThrow(
      'Column 1 is invalid. Columns are 1-based.',
    );
    expect(() => resolveColumnIds(headers, '5', { zero: true })).toThrow(
      "The last column is 'name' at index 4.",
    );
    expect(() => matchColumnIdentifier([], 1)).toThrow("The last column is '' at index 0.");
  });

  it("preserves exact diagnostics beyond JavaScript's safe integer range", () => {
    const exact = '9007199254740993';

    expect(() => resolveColumnIds(headers, exact)).toThrow(
      `Column ${exact} is invalid. The last column is 'name' at index 5.`,
    );
    expect(() => resolveColumnIds(headers, `${exact}:9007199254740994`)).toThrow(
      `Column ${exact} is invalid. The last column is 'name' at index 5.`,
    );
  });

  it('bounds work and allocation before rejecting a large range', () => {
    const heapBefore = process.memoryUsage().heapUsed;
    const started = performance.now();

    expect(() => resolveColumnIds(headers, '1:2_000_000')).toThrow(
      "Column 6 is invalid. The last column is 'name' at index 5.",
    );

    expect(performance.now() - started).toBeLessThan(100);
    expect(process.memoryUsage().heapUsed - heapBefore).toBeLessThan(8 * 1024 * 1024);
  });

  it('uses a stable domain error for invalid identifiers', () => {
    expect.assertions(2);
    try {
      resolveColumnIds(headers, 'unknown');
    } catch (error) {
      expect(error).toBeInstanceOf(ColumnIdentifierError);
      expect(error).toMatchObject({ code: 'ERR_CSV_INVALID_VALUE', path: 'column' });
    }
  });

  it('formats single default and tuple headers with stable tuple punctuation', () => {
    expect(() => resolveColumnIds(['only'], 'missing', { defaultHeaders: true })).toThrow(
      "Column names are: 'only',",
    );
    expect(() => resolveColumnIds(['only'], 'missing', { tupleColumnNames: true })).toThrow(
      "Column names are: 'only',",
    );
  });

  it('escapes header names using stable string representation', () => {
    const escapedHeaders = ["a'b", 'both\'"', 'slash\\tab\tline\nreturn\r'];

    expect(() => resolveColumnIds(escapedHeaders, 'missing')).toThrow(
      `Column names are: "a'b", 'both\\'"', 'slash\\\\tab\\tline\\nreturn\\r'`,
    );
  });

  it('rethrows unexpected non-compatibility failures', () => {
    const headersWithThrowingIndexOf = new Proxy(['a'], {
      get: (target, property, receiver) => {
        if (property === 'indexOf') throw new TypeError('index failure');
        return Reflect.get(target, property, receiver) as unknown;
      },
    });

    expect(() => resolveColumnIds(headersWithThrowingIndexOf, 'name')).toThrow('index failure');
  });
});

describe('quoted column names', () => {
  const headers = ['id', 'Last, First', '3', 'say "hi"', '"raw"', ''];

  it('splits a list at commas outside quotes', () => {
    expect(splitColumnList('id,"Last, First",3-5')).toEqual(['id', '"Last, First"', '3-5']);
    expect(splitColumnList('a,,b')).toEqual(['a', '', 'b']);
    expect(splitColumnList('"a,b')).toEqual(['"a', 'b']);
  });

  it('matches names only, so a quoted number is not an index', () => {
    expect(resolveColumnIds(headers, '"Last, First",id')).toEqual([1, 0]);
    expect(resolveColumnIds(headers, '"3"')).toEqual([2]);
    expect(resolveColumnIds(headers, '"say ""hi"""')).toEqual([3]);
    expect(resolveColumnIds(headers, '""')).toEqual([5]);
  });

  it('still finds a header that has quotes in its name', () => {
    expect(resolveColumnIds(headers, '"raw"')).toEqual([4]);
  });

  it('reports an unknown quoted name unless unknown columns are ignored', () => {
    expect(() => resolveColumnIds(headers, '"1"')).toThrow(
      "Column '1' is invalid. Quoted selectors match column names only.",
    );
    expect(resolveColumnIds(headers, '"1",id', { ignoreUnknown: true })).toEqual([0]);
  });
});

describe('wrong delimiter hint', () => {
  it.each([
    ['id;name', "; try -d ';'"],
    ['id\tname', '; try --tabs'],
    ['id|name', "; try -d '|'"],
    ['id,name', "; try -d ','"],
  ])('suggests a delimiter for %j', (header, hint) => {
    expect(() => resolveColumnIds([header], 'id')).toThrow(
      `. The file may use another delimiter${hint}`,
    );
  });

  it('stays out of files that were split', () => {
    for (const headers of [['id'], ['id', 'a;b']]) {
      expect(() => resolveColumnIds(headers, 'x')).toThrow(/Column names are: '[^.]*$/);
    }
  });
});

describe('makeDefaultHeaders', () => {
  it('uses Typed letter names beyond column z', () => {
    expect(makeDefaultHeaders(28)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
      'g',
      'h',
      'i',
      'j',
      'k',
      'l',
      'm',
      'n',
      'o',
      'p',
      'q',
      'r',
      's',
      't',
      'u',
      'v',
      'w',
      'x',
      'y',
      'z',
      'aa',
      'bb',
    ]);
    expect(makeDefaultHeaders(53).at(-1)).toBe('aaa');
  });
});
