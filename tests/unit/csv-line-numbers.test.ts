import { describe, expect, it } from 'vitest';

import { parseCsv } from '@services/parsing/csv';
import { csvDataLineNumbers, withCsvReaderLineNumbers } from '@services/parsing/csv-line-numbers';

describe('CSV reader line numbers', () => {
  it('uses physical-line semantics for a multiline header', () => {
    const input = '"a\nb",c\nx,y\n';
    const table = parseCsv(input);

    expect(withCsvReaderLineNumbers(table, input, {})).toEqual({
      headers: ['1', 'a\nb', 'c'],
      rows: [['2', 'x', 'y']],
      defaultHeaders: false,
    });
    expect(csvDataLineNumbers(input, {}, 1)).toEqual([2]);
  });

  it('numbers every record before generating headerless default columns', () => {
    const input = 'x,y\na,b\n';
    const options = { noHeaderRow: true } as const;
    const table = parseCsv(input, options);

    expect(withCsvReaderLineNumbers(table, input, options)).toEqual({
      headers: ['a', 'b', 'c'],
      rows: [
        ['1', 'x', 'y'],
        ['2', 'a', 'b'],
      ],
      defaultHeaders: true,
    });
  });

  it('starts reader line numbers after dropping skipped physical lines', () => {
    const input = '"metadata\n"h\n1",b\nx,2\n';
    const options = { skipLines: 1 } as const;
    const table = parseCsv(input, options);

    expect(withCsvReaderLineNumbers(table, input, options)).toEqual({
      headers: ['1', 'h\n1', 'b'],
      rows: [['2', 'x', '2']],
      defaultHeaders: false,
    });
    expect(csvDataLineNumbers(input, options, 1)).toEqual([2]);
  });

  it('tracks escaped newlines, doubled quotes, and skipped field spaces', () => {
    const escapedInput = 'a,b\nx\\\ny,z\nq,r';
    const escapedOptions = { escapechar: '\\' } as const;
    expect(
      withCsvReaderLineNumbers(
        parseCsv(escapedInput, escapedOptions),
        escapedInput,
        escapedOptions,
      ),
    ).toEqual({
      headers: ['line_numbers', 'a', 'b'],
      rows: [
        ['2', 'x\ny', 'z'],
        ['3', 'q', 'r'],
      ],
      defaultHeaders: false,
    });

    const doubledInput = '"a""b\nc",d\nx,y\n';
    expect(withCsvReaderLineNumbers(parseCsv(doubledInput), doubledInput, {})).toEqual({
      headers: ['1', 'a"b\nc', 'd'],
      rows: [['2', 'x', 'y']],
      defaultHeaders: false,
    });

    const spacedInput = 'a,   "b\nc"\nx, y\n';
    const spacedOptions = { skipInitialSpace: true } as const;
    expect(
      withCsvReaderLineNumbers(parseCsv(spacedInput, spacedOptions), spacedInput, spacedOptions),
    ).toEqual({
      headers: ['1', 'a', 'b\nc'],
      rows: [['2', 'x', 'y']],
      defaultHeaders: false,
    });
  });

  it('keeps escaped CRLF record boundaries and lexical state exact', () => {
    const crlfInput = 'a\\\r\nb,c\r\n';
    const antiOvermergeInput = 'a\\\n"b\nc",d\n';
    const options = { escapechar: '\\', noHeaderRow: true } as const;

    expect(withCsvReaderLineNumbers(parseCsv(crlfInput, options), crlfInput, options).rows).toEqual(
      [
        ['1', 'a\r'],
        ['2', 'b', 'c'],
      ],
    );
    expect(
      withCsvReaderLineNumbers(parseCsv(antiOvermergeInput, options), antiOvermergeInput, options)
        .rows,
    ).toEqual([
      ['2', 'a\n"b'],
      ['3', 'c"', 'd'],
    ]);
  });

  it('handles BOM-only input, unterminated final records, QUOTE_NONE, and no-doublequote', () => {
    expect(csvDataLineNumbers('\uFEFF', {}, 0)).toEqual([]);
    expect(withCsvReaderLineNumbers(parseCsv('\uFEFF'), '\uFEFF', {})).toEqual({
      headers: ['line_numbers'],
      rows: [],
      defaultHeaders: false,
    });
    expect(csvDataLineNumbers('a,b\nx,y', {}, 1)).toEqual([1]);
    expect(csvDataLineNumbers('a,b\n"x,y\n', { quoting: 3 }, 1)).toEqual([1]);
    expect(csvDataLineNumbers('"a""b\nc",d\nx,y\n', { noDoublequote: true }, 2)).toEqual([1, 2]);
  });

  it('uses documented fallback numbering for independently supplied tables', () => {
    expect(
      withCsvReaderLineNumbers({ headers: [], rows: [['x', 'y']] }, '', { noHeaderRow: true }),
    ).toEqual({
      headers: ['a', 'b', 'c'],
      rows: [['1', 'x', 'y']],
      defaultHeaders: true,
    });
    expect(withCsvReaderLineNumbers({ headers: [], rows: [] }, '', { noHeaderRow: true })).toEqual({
      headers: ['a'],
      rows: [],
      defaultHeaders: true,
    });
    expect(withCsvReaderLineNumbers({ headers: ['h'], rows: [['x']] }, 'h\n', {})).toEqual({
      headers: ['line_numbers', 'h'],
      rows: [['1', 'x']],
      defaultHeaders: false,
    });
  });
});
