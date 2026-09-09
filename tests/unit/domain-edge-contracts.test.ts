import { describe, expect, it } from 'vitest';

import { errorMessage } from '@adapters/schema-values';
import { parseWorkbookSheets } from '@adapters/xlsx/workbook';
import { jsonStringify } from '@cli/commands/csvjson/serialization';
import { cliErrorStdout, withCliErrorStdout } from '@cli/errors';
import { jsonFloatText, parseJson } from '@helpers/json-values/core';
import { jsonSyntaxPosition } from '@helpers/json-values/error-positions';
import { resolveNaturalDateLocale } from '@helpers/natural-date-locales';
import { formatTypedCsvRows, inferTypedColumnTypes } from '@services/inference/typed';
import { naturalTimeHour, parseNamedNaturalDateTime } from '@services/inference/typed-datetime';
import {
  daysInMonth,
  shiftRelativeDateTimeMonths,
  validatedNamedDate,
} from '@services/inference/typed-natural-apply';
import {
  localeRelativeQuantity,
  localeRelativeSequence,
} from '@services/inference/typed-natural-sequence';
import { joinCsvTables, sortRows, stackCsvTables } from '@services/transforms';

describe('domain edge contracts', () => {
  it('preserves non-Error diagnostics and optional CLI stdout', () => {
    expect(errorMessage('plain failure')).toBe('plain failure');
    expect(cliErrorStdout('plain failure')).toBe('');
    expect(cliErrorStdout(new Error('unattached'))).toBe('');
    expect(cliErrorStdout(withCliErrorStdout(new Error('attached'), 'partial'))).toBe('partial');
  });

  it('formats large integral JSON numbers and classifies missing delimiters', () => {
    expect(jsonFloatText(10_000_000_000_000_000)).toBe('1e+16');
    expect(jsonStringify(Number.POSITIVE_INFINITY, 2)).toBe('Infinity');
    expect(() => parseJson('[1 2]')).toThrow("JSONDecodeError: Expecting ',' delimiter");
    expect(jsonSyntaxPosition('[1,[', "Unexpected token '['")).toBe(3);
  });

  it('uses workbook defaults for absent names and relationships', () => {
    expect(parseWorkbookSheets('<workbook><sheet/></workbook>', '<Relationships/>')).toEqual([
      { name: '', path: 'xl/worksheets/sheet1.xml' },
    ]);
  });

  it('covers Gregorian leap boundaries and invalid shifted dates', () => {
    expect([
      daysInMonth(2000, 2),
      daysInMonth(1900, 2),
      daysInMonth(2023, 2),
      daysInMonth(2024, 4),
      daysInMonth(2024, 1),
    ]).toEqual([29, 28, 28, 30, 31]);
    expect(shiftRelativeDateTimeMonths(new Date(Number.NaN), 0.5)).toBeUndefined();
  });

  it('handles missing named-date components and unknown meridians', () => {
    const locale = resolveNaturalDateLocale('en_US');
    expect(validatedNamedDate('2024', undefined, '1', locale)).toBeUndefined();
    expect(naturalTimeHour(1, 'unknown', locale)).toBeUndefined();
  });

  it('applies named end-of-day relative dates only to date components', () => {
    const locale = resolveNaturalDateLocale('en_US');
    const source = { year: 2024, month: 1, day: 1 };
    expect(parseNamedNaturalDateTime('eod 1 day', source, locale)).toBe('2024-01-02 17:00:00');
    expect(parseNamedNaturalDateTime('eod 1 hour', source, locale)).toBeUndefined();
  });

  it('handles negative named quantities and locales with absent unit aliases', () => {
    const locale = resolveNaturalDateLocale('en_US');
    expect(localeRelativeQuantity('-one', locale)).toBe(0);
    expect(localeRelativeQuantity('unknown', locale)).toBe(0);
    const sparseLocale = {
      ...locale,
      units: { ...locale.units, second: undefined },
    };
    expect(() => localeRelativeSequence('1 day', sparseLocale)).toThrow(TypeError);
  });

  it('keeps ragged transform inputs deterministic', () => {
    expect(
      joinCsvTables(
        { headers: ['id', 'left'], rows: [[], ['same', 'a']] },
        { headers: ['id', 'right'], rows: [[], ['same', 'b']] },
        { leftKey: 'id', rightKey: 'id', kind: 'full' },
      ).rows,
    ).toEqual([
      ['', '', ''],
      ['same', 'a', 'b'],
    ]);
    expect(
      stackCsvTables(
        [
          { headers: ['a'], rows: [[]] },
          { headers: ['b'], rows: [['value']] },
        ],
        { mode: 'union' },
      ).rows,
    ).toEqual([
      ['', ''],
      ['', 'value'],
    ]);
    expect(
      sortRows({ headers: ['id', 'value'], rows: [['first'], ['second']] }, { column: 'value' })
        .rows,
    ).toEqual([['first'], ['second']]);
  });

  it('normalizes explicit undefined cells in typed row arrays', () => {
    const rows = [[undefined as unknown as string]];
    expect(inferTypedColumnTypes(rows, 1)).toEqual(['boolean']);
    expect(formatTypedCsvRows(rows, ['text'])).toEqual([['']]);
  });
});
