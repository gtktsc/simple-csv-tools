import { describe, expect, it } from 'vitest';

import { formatDbfValue } from '@adapters/dbf/values';
import { strictTextDecoder } from '@adapters/fixed-width-encoding';
import { excelSerialDateText, WINDOWS_DATE_BASE } from '@adapters/xlsx/dates';
import { parseWorksheetRows } from '@adapters/xlsx/worksheet';
import { requiredCapture } from '@adapters/xlsx/xml';
import { normalizeIn2csvHeaders } from '@cli/commands/in2csv/dispatch';
import { cliCommandSlug } from '@constants/commands';
import { parseCsvObjects } from '@services/csv-objects';
import { normalizeTimezone } from '@services/inference/typed-date-utils';
import { integerFromFloat, timeDeltaFloatMicroseconds } from '@services/inference/typed-duration';

describe('residual core contracts', () => {
  it('reports unsupported strict decoders without weakening encoding checks', () => {
    expect(strictTextDecoder('definitely-not-an-encoding')).toBeUndefined();
  });

  it('formats textual DBF infinities', () => {
    const field = { name: 'value', type: 'F', length: 9, decimals: 2 };
    expect(formatDbfValue(Buffer.from('+Infinity'), field, 'ascii')).toBe('inf');
    expect(formatDbfValue(Buffer.from('-inf'), field, 'ascii')).toBe('-inf');
    expect(formatDbfValue(Buffer.from('\t 1'), field, 'ascii')).toBe('1.0');
    expect(formatDbfValue(Buffer.from('1e20'), field, 'ascii')).toBe('1e+20');
  });

  it('rounds Excel serial milliseconds above the midpoint', () => {
    expect(excelSerialDateText('0.000000006', 'time', WINDOWS_DATE_BASE)).toBe('00:00:00.001000');
  });

  it('pads trusted worksheet dimensions and validates shared-string indices', () => {
    expect(
      parseWorksheetRows(
        '<worksheet><dimension ref="A1:B3"/><sheetData><row r="1"/></sheetData></worksheet>',
        [],
        new Map(),
        WINDOWS_DATE_BASE,
        false,
      ),
    ).toEqual([
      ['', ''],
      ['', ''],
      ['', ''],
    ]);
    expect(
      parseWorksheetRows(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v></v></c></row></sheetData></worksheet>',
        [],
        new Map(),
        WINDOWS_DATE_BASE,
        false,
      ),
    ).toEqual([['']]);
    expect(() =>
      parseWorksheetRows(
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>bad</v></c></row></sheetData></worksheet>',
        [],
        new Map(),
        WINDOWS_DATE_BASE,
        false,
      ),
    ).toThrow("ValueError: invalid literal for int() with base 10: 'bad'");
  });

  it('rejects absent XML captures and unknown command names', () => {
    expect(() => requiredCapture(undefined)).toThrow('Invalid XLSX XML capture');
    expect(() => cliCommandSlug('unknown' as never)).toThrow('Unknown CLI command: unknown');
    expect(cliCommandSlug('simple-csv-clean')).toBe('csvclean');
  });

  it('rejects extra object cells with source line context', () => {
    expect(() => parseCsvObjects('a\n1,2\n')).toThrow('line 2 contains 2 cells for 1 headers');
  });

  it('keeps empty converted inputs empty', () => {
    expect(normalizeIn2csvHeaders([], process.cwd())).toEqual({ rows: [], stderr: '' });
  });

  it('rejects invalid timezones and non-finite duration conversions', () => {
    expect(normalizeTimezone('Europe/Warsaw')).toBeUndefined();
    expect(() => integerFromFloat(Number.POSITIVE_INFINITY)).toThrow(
      'cannot convert float infinity to integer',
    );
    expect(() => timeDeltaFloatMicroseconds(Number.NEGATIVE_INFINITY)).toThrow(
      'cannot convert float infinity to integer',
    );
  });
});
