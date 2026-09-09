import { describe, expect, it } from 'vitest';

import {
  CsvRecordBoundaryScanner,
  scanCsvRecordBoundaries,
} from '@services/parsing/csv-record-boundaries';

describe('CSV record boundary scanner', () => {
  it('preserves a leading BOM without treating BOM-only input as a record', () => {
    expect(scanCsvRecordBoundaries('\uFEFF', {}, ',')).toEqual([]);
    expect(scanCsvRecordBoundaries('\uFEFFa,b\n', {}, ',')).toEqual([
      { raw: '\uFEFFa,b\n', lineSpan: 1 },
    ]);
  });

  it('retains ambiguous tokens across writes and flushes an unterminated record', () => {
    const scanner = new CsvRecordBoundaryScanner(
      {
        escapechar: '\\',
        skipInitialSpace: true,
      },
      ',',
    );

    expect(scanner.write('\uFEFF  "a')).toEqual([]);
    expect(scanner.write('""b",c\r')).toEqual([]);
    expect(scanner.write('\n')).toEqual([{ raw: '\uFEFF  "a""b",c\r\n', lineSpan: 1 }]);
    expect(scanner.write('x\\')).toEqual([]);
    expect(scanner.end('')).toEqual([{ raw: 'x\\', lineSpan: 1 }]);
  });

  it('keeps escaped and quoted line breaks inside their lexical records', () => {
    expect(scanCsvRecordBoundaries('a\\\n"b\nc",d\n', { escapechar: '\\' }, ',')).toEqual([
      { raw: 'a\\\n"b\n', lineSpan: 2 },
      { raw: 'c",d\n', lineSpan: 1 },
    ]);
    expect(scanCsvRecordBoundaries('"a\r\nb",c', {}, ',')).toEqual([
      { raw: '"a\r\nb",c', lineSpan: 2 },
    ]);
    expect(
      scanCsvRecordBoundaries(
        "'a\nb';c\n",
        {
          escapechar: '§',
          quotechar: "'",
        },
        ';',
      ),
    ).toEqual([{ raw: "'a\nb';c\n", lineSpan: 2 }]);
    expect(scanCsvRecordBoundaries('a\\\n', { escapechar: '\\' }, ',')).toEqual([
      { raw: 'a\\\n', lineSpan: 1 },
    ]);
    expect(scanCsvRecordBoundaries('"a\\\r\n', { escapechar: '\\' }, ',')).toEqual([
      { raw: '"a\\\r\n', lineSpan: 1 },
    ]);
  });

  it('honors QUOTE_NONE and no-doublequote boundary state', () => {
    expect(
      scanCsvRecordBoundaries(
        '"a\nb",c\n',
        {
          quoting: 3,
          escapechar: '\\',
        },
        ',',
      ),
    ).toEqual([
      { raw: '"a\n', lineSpan: 1 },
      { raw: 'b",c\n', lineSpan: 1 },
    ]);
    expect(
      scanCsvRecordBoundaries(
        '"a""\nb",c\n',
        {
          noDoublequote: true,
          escapechar: '\\',
        },
        ',',
      ),
    ).toEqual([
      { raw: '"a""\n', lineSpan: 1 },
      { raw: 'b",c\n', lineSpan: 1 },
    ]);
  });

  it('keeps an escape after a closing doubled quote literal', () => {
    expect(scanCsvRecordBoundaries('"a"\\\nb\n', { escapechar: '\\' }, ',')).toEqual([
      { raw: '"a"\\\n', lineSpan: 1 },
      { raw: 'b\n', lineSpan: 1 },
    ]);
    expect(
      scanCsvRecordBoundaries(
        '"a"\\\nb\n',
        {
          escapechar: '\\',
          noDoublequote: true,
        },
        ',',
      ),
    ).toEqual([{ raw: '"a"\\\nb\n', lineSpan: 2 }]);
  });

  it('counts a trailing escaped bare CR as one physical line', () => {
    expect(scanCsvRecordBoundaries('a\\\r', { escapechar: '\\' }, ',')).toEqual([
      { raw: 'a\\\r', lineSpan: 1 },
    ]);
  });
});
