import { describe, expect, it, vi } from 'vitest';

import { isNullLike } from '@helpers/nulls';
import {
  formatTimeDeltaMicroseconds,
  formatTimeDeltaSeconds,
  formatTypedCsvCell,
  formatTypedCsvRows,
  inferTypedColumnTypes,
  normalizeTypedNumberText,
  parseDateTimeWithFormat,
  parseDateWithFormat,
  parseTimeDeltaMicroseconds,
  parseTimeDeltaSeconds,
  parseTypedBoolean,
  parseTypedNumber,
} from '@services/inference/typed';
import {
  canonicalTypedDecimalText,
  roundHalfEvenDecimalDigits,
  unicodeDecimalDigit,
} from '@services/inference/typed-numbers';

describe('typed type inference', () => {
  it('uses the default type preference and ignores missing cells', () => {
    const rows = [
      ['yes', '1,234.50', '4:10', '2020-01-02', '2020-01-02T03:04:05Z', 'hello'],
      ['no', '2', '1.2m', '2021-02-03', '2021-02-03 04:05:06', 'world'],
    ];

    expect(inferTypedColumnTypes(rows, 7)).toEqual([
      'boolean',
      'number',
      'timedelta',
      'date',
      'datetime',
      'text',
      'boolean',
    ]);
  });

  it('honors blanks, custom formats, leading-zero rules, and invalid dates', () => {
    expect(inferTypedColumnTypes([['']], 1, { blanks: true })).toEqual(['text']);
    expect(inferTypedColumnTypes([['null'], ['N/A']], 1)).toEqual(['boolean']);
    expect(inferTypedColumnTypes([['001']], 1, { noLeadingZeroes: true })).toEqual(['text']);
    expect(inferTypedColumnTypes([['20200102']], 1)).toEqual(['number']);
    expect(inferTypedColumnTypes([['20200102']], 1, { dateFormat: '%Y%m%d' })).toEqual(['date']);
    expect(
      inferTypedColumnTypes([['20200102-0304']], 1, {
        datetimeFormat: '%Y%m%d-%H%M',
      }),
    ).toEqual(['datetime']);
    expect(inferTypedColumnTypes([['2020-99-99']], 1)).toEqual(['text']);
    expect(inferTypedColumnTypes([['2020-01-02T03:04:05+99:99']], 1)).toEqual(['text']);
  });

  it('strips supported whitespace for Boolean, Number, and TimeDelta inference', () => {
    for (const whitespace of ['\u001c', '\u001d', '\u001e', '\u001f', '\u0085']) {
      expect(inferTypedColumnTypes([[`${whitespace}true${whitespace}`]], 1)).toEqual(['boolean']);
      expect(parseTypedNumber(`${whitespace}2${whitespace}`)).toBe(2);
      expect(parseTimeDeltaMicroseconds(`${whitespace}2s${whitespace}`)).toBe(2_000_000n);
    }
    expect(inferTypedColumnTypes([['\uFEFF1\uFEFF']], 1)).toEqual(['text']);
    expect(inferTypedColumnTypes([['\uFEFFtrue\uFEFF']], 1)).toEqual(['text']);
    expect(inferTypedColumnTypes([['\uFEFF2s\uFEFF']], 1)).toEqual(['text']);
  });

  it('matches Typed Boolean comma removal before null and truth-value matching', () => {
    expect(parseTypedBoolean('t,r,u,e')).toBe(true);
    expect(parseTypedBoolean('y,e,s')).toBe(true);
    expect(parseTypedBoolean('n,o')).toBe(false);
    expect(parseTypedBoolean('1,,')).toBe(true);
    expect(parseTypedBoolean(',,')).toBe(null);
    expect(inferTypedColumnTypes([['t,r,u,e'], ['n,o'], [',,']], 1)).toEqual(['boolean']);
    expect(formatTypedCsvCell(',,', 'boolean')).toBe('');
  });

  it('normalizes input null tokens without stripping configuration', () => {
    expect(isNullLike('\u001cNULL\u0085')).toBe(true);
    expect(isNullLike('\uFEFFnull\uFEFF')).toBe(false);
    expect(isNullLike('\u001cmissing\u001f', { nullValues: ['MISSING'] })).toBe(true);
    expect(isNullLike(' MISSING ', { nullValues: [' MISSING '] })).toBe(false);
    expect(isNullLike('NA', { blanks: true })).toBe(false);
    expect(isNullLike(' missing ', { blanks: true, nullValues: ['MISSING'] })).toBe(true);
  });
});

describe('typed number compatibility', () => {
  it('parses locale separators, currency, percentages, and Unicode decimal digits', () => {
    expect(parseTypedNumber('$1,234.50%')).toBe(1234.5);
    expect(parseTypedNumber('-€1.234,50%', { locale: 'de_DE' })).toBe(-1234.5);
    expect(parseTypedNumber('1\u202f234,50', { locale: 'fr_FR' })).toBe(1234.5);
    expect(parseTypedNumber('١٢٣.٥')).toBe(123.5);
    expect(parseTypedNumber('۱۲۳.۵')).toBe(123.5);
    expect(parseTypedNumber('१२३.५')).toBe(123.5);
  });

  it('strips currency symbols once in configured order', () => {
    expect(parseTypedNumber('$1€')).toBe(1);
    expect(parseTypedNumber('€1$')).toBe(1);
    for (const value of ['$€1$€', '€$1€$', '£$1£$', '$£1$£']) {
      expect(parseTypedNumber(value)).toBeUndefined();
      expect(inferTypedColumnTypes([[value]], 1)).toEqual(['text']);
    }
  });

  it('removes only the exact Babel grouping symbol for each locale', () => {
    expect(parseTypedNumber('1\u202f234', { locale: 'fr_FR' })).toBe(1234);
    expect(parseTypedNumber('1\u00a0234', { locale: 'fr_FR' })).toBeUndefined();
    expect(parseTypedNumber('1\u00a0234', { locale: 'ru_RU' })).toBe(1234);
    expect(parseTypedNumber('1\u202f234', { locale: 'ru_RU' })).toBeUndefined();
  });

  it('matches Decimal syntax and applies the leading-zero check', () => {
    expect(parseTypedNumber('.5')).toBe(0.5);
    expect(parseTypedNumber('1.')).toBe(1);
    expect(parseTypedNumber('1e3')).toBe(1000);
    expect(parseTypedNumber('+001', { noLeadingZeroes: true })).toBe(1);
    expect(parseTypedNumber('001', { noLeadingZeroes: true })).toBeUndefined();
    expect(parseTypedNumber('-001', { noLeadingZeroes: true })).toBeUndefined();
    expect(parseTypedNumber('00.1', { noLeadingZeroes: true })).toBeUndefined();
    expect(parseTypedNumber('quack')).toBeUndefined();
    expect(parseTypedNumber('sNaN')).toBeUndefined();
    expect(parseTypedNumber('NaN')).toBeNaN();
    expect(parseTypedNumber('Infinity')).toBe(Infinity);
    expect(parseTypedNumber('-Infinity')).toBe(-Infinity);
  });

  it('matches Decimal underscores, repeated signs, and quiet NaN payloads', () => {
    expect(parseTypedNumber('1__000')).toBe(1000);
    expect(formatTypedCsvCell('1_e_1_0', 'number')).toBe('1E+10');
    expect(parseTypedNumber('--1')).toBe(1);
    expect(parseTypedNumber('-+1')).toBe(-1);
    expect(parseTypedNumber('---1')).toBeUndefined();
    expect(parseTypedNumber('NaN123')).toBeNaN();
    expect(formatTypedCsvCell('NaN000123', 'number')).toBe('NaN123');
    expect(formatTypedCsvCell('-NaN123', 'number')).toBe('NaN123');
    expect(formatTypedCsvCell('--NaN123', 'number')).toBe('-NaN123');
    expect(formatTypedCsvCell('NaN12345678901234567890123456789', 'number')).toBe(
      'NaN2345678901234567890123456789',
    );
  });

  it('checks no-leading-zeroes before Decimal normalizes underscores and Unicode digits', () => {
    expect(parseTypedNumber('01', { noLeadingZeroes: true })).toBeUndefined();
    expect(parseTypedNumber('0_.1', { noLeadingZeroes: true })).toBeUndefined();
    expect(parseTypedNumber('_01', { noLeadingZeroes: true })).toBe(1);
    expect(parseTypedNumber('--001', { noLeadingZeroes: true })).toBe(1);
    for (const value of ['٠١', '۰۱', '０１', '०१']) {
      expect(parseTypedNumber(value, { noLeadingZeroes: true })).toBe(1);
    }
  });

  it('translates every Unicode 16 decimal digit block added after Unicode 14', () => {
    const zeroCodePoints = [0x10d40, 0x116d0, 0x116da, 0x11bf0, 0x16130, 0x16d70, 0x1ccf0, 0x1e5f1];
    for (const zero of zeroCodePoints) {
      expect(parseTypedNumber(String.fromCodePoint(zero + 1))).toBe(1);
    }
  });

  it('normalizes valid locales and rejects invalid locale identifiers', () => {
    expect(normalizeTypedNumberText('-$1,234.50%')).toBe('-1234.50');
    expect(normalizeTypedNumberText('1.234,50', 'de_DE')).toBe('1234.50');
    expect(normalizeTypedNumberText('١٢٣.٤', 'ar_EG')).toBe('123.4');
    expect(normalizeTypedNumberText('١٢٣٫٤', 'ar_EG')).toBe('123٫4');
    expect(normalizeTypedNumberText('1', 'zh_Hans_CN')).toBe('1');
    expect(normalizeTypedNumberText('1', 'es_419')).toBe('1');
    expect(normalizeTypedNumberText('1', 'en_US_POSIX')).toBe('1');
    expect(() => normalizeTypedNumberText('1', '')).toThrow('ValueError: empty locale identifier');
    expect(() => normalizeTypedNumberText('1', '123_US')).toThrow(
      "ValueError: expected only letters, got '123'",
    );
    expect(() => normalizeTypedNumberText('1,234.50', 'not_a_locale')).toThrow(
      "ValueError: 'not_a_locale' is not a valid locale identifier",
    );
    expect(() => normalizeTypedNumberText('1,234.50', 'zz_ZZ')).toThrow(
      "UnknownLocaleError: unknown locale 'zz_ZZ'",
    );
  });

  it('serializes Decimals using canonical text', () => {
    expect(formatTypedCsvCell('001.2300', 'number')).toBe('1.2300');
    expect(formatTypedCsvCell('1.', 'number')).toBe('1');
    expect(formatTypedCsvCell('1e3', 'number')).toBe('1E+3');
    expect(formatTypedCsvCell('1.0e3', 'number')).toBe('1.0E+3');
    expect(formatTypedCsvCell('12e3', 'number')).toBe('1.2E+4');
    expect(formatTypedCsvCell('1e-3', 'number')).toBe('0.001');
    expect(formatTypedCsvCell('1e-7', 'number')).toBe('1E-7');
    expect(formatTypedCsvCell('-0.00', 'number')).toBe('-0.00');
    expect(formatTypedCsvCell('NaN', 'number')).toBe('NaN');
    expect(formatTypedCsvCell('Infinity', 'number')).toBe('Infinity');
    expect(formatTypedCsvCell('-Infinity', 'number')).toBe('-Infinity');
    expect(formatTypedCsvCell('.5', 'number')).toBe('0.5');
    expect(formatTypedCsvCell('quack', 'number')).toBe('NaN');
  });

  it('applies the configured Decimal context during typed number casts', () => {
    expect(() => parseTypedNumber('1e1000000')).toThrow("Overflow: [<class 'decimal.Overflow'>]");
    expect(() => inferTypedColumnTypes([['1e1000000'], ['2']], 1)).toThrow(
      "Overflow: [<class 'decimal.Overflow'>]",
    );
    expect(parseTypedNumber('1e1000000000000000000')).toBeUndefined();
    expect(inferTypedColumnTypes([['1e1000000000000000000'], ['2']], 1)).toEqual(['text']);
    expect(formatTypedCsvCell('0e1000000', 'number')).toBe('0E+999999');
    expect(formatTypedCsvCell('1e-1000027', 'number')).toBe('0E-1000026');
    expect(formatTypedCsvCell('9.9e-1000027', 'number')).toBe('1E-1000026');
    expect(formatTypedCsvCell('1.2345678901234567890123456785', 'number')).toBe(
      '1.234567890123456789012345678',
    );
    expect(formatTypedCsvCell('1.2345678901234567890123456795', 'number')).toBe(
      '1.234567890123456789012345680',
    );
    expect(formatTypedCsvCell('99999999999999999999999999995', 'number')).toBe(
      '1.000000000000000000000000000E+29',
    );
    expect(formatTypedCsvCell('1.2345678901234567890123456784', 'number')).toBe(
      '1.234567890123456789012345678',
    );
    expect(formatTypedCsvCell('1.2345678901234567890123456786', 'number')).toBe(
      '1.234567890123456789012345679',
    );
    expect(formatTypedCsvCell('1e-1000028', 'number')).toBe('0E-1000026');
    expect(formatTypedCsvCell('149e-1000028', 'number')).toBe('1E-1000026');
    expect(formatTypedCsvCell('151e-1000028', 'number')).toBe('2E-1000026');
    expect(formatTypedCsvCell('0e-1000027', 'number')).toBe('0E-1000026');
    expect(
      formatTypedCsvCell('1.7270967614961012107672587652527030741678901e-1000000', 'number'),
    ).toBe('1.72709676149610121076725877E-1000000');
  });

  it('covers Decimal normalization and context boundary primitives directly', () => {
    expect(normalizeTypedNumberText('+NaN000123')).toBe('NaN000123');
    expect(unicodeDecimalDigit('')).toBeUndefined();
    expect(canonicalTypedDecimalText('1e-2000000000000000000')).toBeUndefined();
    expect(roundHalfEvenDecimalDigits('', '')).toBe(false);
    expect(roundHalfEvenDecimalDigits('', '5')).toBe(false);
  });
});

describe('typed TimeDelta compatibility', () => {
  it.each([
    ['4:13', 253],
    [':13', 13],
    ['4:13:02', 15182],
    ['2:04:13:02.266', 187982.266],
    ['2 days,  4:13:02', 187982],
    ['1 week, 4:13:02', 619982],
    ['1 week, 2 days, 4:13:02', 792782],
    ['1w3d2h32m', 873120],
    ['5 hours, 34 minutes, 56 seconds', 20096],
    ['1.75 seconds', 1.75],
    ['+ 32 m 1 s', 1921],
    ['-32 m 1 s', -1921],
    ['1m,', 60],
    ['|1m', 60],
    ['1.234m', 74],
    ['-1.5m 2s', -88],
  ])('parses %s', (value, expected) => {
    expect(parseTimeDeltaSeconds(value)).toBe(expected);
  });

  it.each([
    '',
    'garbage',
    '32 m - 1 s',
    '32 m + 1 s',
    '1.2s 3.4s',
    '1 second 2 minutes',
    '1m 2m',
    '1s 2m',
  ])('rejects %j', (value) => {
    expect(parseTimeDeltaSeconds(value)).toBeUndefined();
  });

  it.each(['1.2.3s', '1..2s'])('preserves float conversion errors for %j', (value) => {
    expect(() => parseTimeDeltaSeconds(value)).toThrow(
      `ValueError: could not convert string to float: '${value.slice(0, -1)}'`,
    );
  });

  it('preserves exact microseconds and datetime.timedelta range boundaries', () => {
    expect(parseTimeDeltaMicroseconds('999999999d')).toBe(86_399_999_913_600_000_000n);
    expect(parseTimeDeltaSeconds('999999999d')).toBe(86_399_999_913_600);
    expect(formatTypedCsvCell('999999999d', 'timedelta')).toBe('999999999 days, 0:00:00');
    expect(formatTimeDeltaMicroseconds(86_399_999_999_999_999_999n)).toBe(
      '999999999 days, 23:59:59.999999',
    );
    expect(formatTimeDeltaMicroseconds(-86_399_999_913_600_000_000n)).toBe(
      '-999999999 days, 0:00:00',
    );
    expect(parseTimeDeltaMicroseconds('0.0000005s')).toBe(0n);
    expect(parseTimeDeltaMicroseconds('0.0000015s')).toBe(2n);
    expect(parseTimeDeltaMicroseconds('1.0000005s')).toBe(1_000_001n);
    expect(parseTimeDeltaMicroseconds('1.0000015s')).toBe(1_000_001n);
  });

  it('matches datetime.timedelta overflow diagnostics', () => {
    expect(() => parseTimeDeltaMicroseconds('1000000000d')).toThrow(
      'OverflowError: days=1000000000; must have magnitude <= 999999999',
    );
    expect(() => parseTimeDeltaMicroseconds('-1000000000d')).toThrow(
      'OverflowError: days=-1000000000; must have magnitude <= 999999999',
    );
    expect(() => parseTimeDeltaMicroseconds('142857143w')).toThrow(
      'OverflowError: days=1000000001; must have magnitude <= 999999999',
    );
    expect(() => parseTimeDeltaMicroseconds('-142857143w')).toThrow(
      'OverflowError: days=-1000000001; must have magnitude <= 999999999',
    );
    expect(() => parseTimeDeltaMicroseconds('999999999999999999999w')).toThrow(
      'OverflowError: integer too large to convert to C int',
    );
    expect(() => parseTimeDeltaMicroseconds('999999999d23h59m59.999999s')).toThrow(
      'OverflowError: days=1000000000; must have magnitude <= 999999999',
    );
  });

  it('uses zero for a forced invalid TimeDelta cell', () => {
    expect(formatTypedCsvCell('garbage', 'timedelta')).toBe('0:00:00');
  });

  it.each([
    [0, '0:00:00'],
    [253, '0:04:13'],
    [187982.266, '2 days, 4:13:02.266000'],
    [-1, '-1 day, 23:59:59'],
    [-86400.5, '-2 days, 23:59:59.500000'],
    [0.0000005, '0:00:00'],
    [0.0000015, '0:00:00.000002'],
    [1.0000015, '0:00:01.000001'],
    [59.9999996, '0:01:00'],
  ])('formats %s like datetime.timedelta', (value, expected) => {
    expect(formatTimeDeltaSeconds(value)).toBe(expected);
  });
});

describe('typed date compatibility', () => {
  it("uses Typed Date's fixed natural date source for relative days and weekdays", () => {
    expect(parseDateWithFormat('today', undefined)).toBe('0001-01-01');
    expect(parseDateWithFormat('tomorrow', undefined)).toBe('0001-01-02');
    expect(parseDateWithFormat('yesterday', undefined)).toBeUndefined();
    expect(parseDateWithFormat('Friday', undefined)).toBe('0001-01-05');
    expect(parseDateWithFormat('this Friday', undefined)).toBe('0001-01-05');
    expect(parseDateWithFormat('next Friday', undefined)).toBe('0001-01-12');
    expect(parseDateWithFormat('Monday', undefined)).toBe('0001-01-08');
    expect(parseDateWithFormat('last Friday', undefined)).toBeUndefined();
  });

  it("uses Typed Date's fixed source for relative calendar units", () => {
    expect(parseDateWithFormat('2 days', undefined)).toBe('0001-01-03');
    expect(parseDateWithFormat('in one day', undefined)).toBe('0001-01-02');
    expect(parseDateWithFormat('in eleven days', undefined)).toBe('0001-01-12');
    expect(parseDateWithFormat('in twelve days', undefined)).toBeUndefined();
    expect(parseDateWithFormat('in thirteen days', undefined)).toBe('0001-01-14');
    expect(parseDateWithFormat('2 days ago', undefined)).toBeUndefined();
    expect(parseDateWithFormat('in 2 days ago', undefined)).toBeUndefined();
    expect(parseDateWithFormat('in 2 weeks', undefined)).toBe('0001-01-15');
    expect(parseDateWithFormat('in 2 months', undefined)).toBe('0001-03-01');
    expect(parseDateWithFormat('1 month ago', undefined)).toBeUndefined();
    expect(parseDateWithFormat('in 2 years', undefined)).toBe('0003-01-01');
    expect(parseDateWithFormat('next day', undefined)).toBe('0001-01-02');
    expect(parseDateWithFormat('last day', undefined)).toBeUndefined();
    expect(parseDateWithFormat('this day', undefined)).toBeUndefined();
    expect(parseDateWithFormat('next week', undefined)).toBe('0001-01-08');
    expect(parseDateWithFormat('this week', undefined)).toBe('0001-01-05');
    expect(parseDateWithFormat('next month', undefined)).toBe('0001-02-01');
    expect(parseDateWithFormat('this month', undefined)).toBe('0001-01-31');
    expect(parseDateWithFormat('next year', undefined)).toBe('0002-01-01');
    expect(parseDateWithFormat('this year', undefined)).toBe('0001-12-31');
    expect(parseDateWithFormat('last month', undefined)).toBeUndefined();
    expect(parseDateWithFormat('last year', undefined)).toBeUndefined();
  });

  it("uses Typed DateTime's construction-day source for relative dates and clocks", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat('today', undefined)).toBe('2026-07-13 00:00:00');
      expect(parseDateTimeWithFormat('tomorrow', undefined)).toBe('2026-07-14 00:00:00');
      expect(parseDateTimeWithFormat('yesterday', undefined)).toBe('2026-07-12 00:00:00');
      expect(parseDateTimeWithFormat('Friday', undefined)).toBe('2026-07-17 00:00:00');
      expect(parseDateTimeWithFormat('this Friday', undefined)).toBe('2026-07-17 00:00:00');
      expect(parseDateTimeWithFormat('next Friday', undefined)).toBe('2026-07-24 00:00:00');
      expect(parseDateTimeWithFormat('last Friday', undefined)).toBe('2026-07-10 00:00:00');
      expect(parseDateTimeWithFormat('tomorrow 5pm', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('next Fri 17:00', undefined)).toBe('2026-07-24 17:00:00');
      expect(parseDateTimeWithFormat('next Friday 6:30 AM', undefined)).toBe('2026-07-24 06:30:00');
      expect(parseDateTimeWithFormat('tomorrow 5', undefined)).toBeUndefined();

      vi.setSystemTime(new Date(2026, 6, 16, 12));
      expect(parseDateTimeWithFormat('previous Monday', undefined)).toBe('2026-07-13 00:00:00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('matches natural date relative unit and calendar-boundary arithmetic', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat('in 2 days', undefined)).toBe('2026-07-15 00:00:00');
      expect(parseDateTimeWithFormat('2 days ago', undefined)).toBe('2026-07-11 00:00:00');
      expect(parseDateTimeWithFormat('in a day', undefined)).toBe('2026-07-14 00:00:00');
      expect(parseDateTimeWithFormat('in twenty days', undefined)).toBe('2026-08-02 00:00:00');
      expect(parseDateTimeWithFormat('in 2.5 weeks', undefined)).toBe('2026-07-30 00:00:00');
      expect(parseDateTimeWithFormat('2.5 weeks ago', undefined)).toBe('2026-06-25 00:00:00');
      expect(parseDateTimeWithFormat('in 1.5 months', undefined)).toBe('2026-08-28 00:00:00');
      expect(parseDateTimeWithFormat('1.5 months ago', undefined)).toBe('2026-05-29 00:00:00');
      expect(parseDateTimeWithFormat('in 1.5 years', undefined)).toBe('2028-01-13 00:00:00');
      expect(parseDateTimeWithFormat('1.5 years ago', undefined)).toBe('2025-01-13 00:00:00');
      expect(parseDateTimeWithFormat('next day', undefined)).toBe('2026-07-14 00:00:00');
      expect(parseDateTimeWithFormat('last day', undefined)).toBe('2026-07-12 00:00:00');
      expect(parseDateTimeWithFormat('this day', undefined)).toBe('2026-07-13 17:00:00');
      expect(parseDateTimeWithFormat('last week', undefined)).toBe('2026-07-06 00:00:00');
      expect(parseDateTimeWithFormat('this week', undefined)).toBe('2026-07-17 00:00:00');
      expect(parseDateTimeWithFormat('next month', undefined)).toBe('2026-08-01 00:00:00');
      expect(parseDateTimeWithFormat('last month', undefined)).toBe('2026-06-01 00:00:00');
      expect(parseDateTimeWithFormat('this month', undefined)).toBe('2026-07-31 00:00:00');
      expect(parseDateTimeWithFormat('next year', undefined)).toBe('2027-01-01 00:00:00');
      expect(parseDateTimeWithFormat('last year', undefined)).toBe('2025-01-01 00:00:00');
      expect(parseDateTimeWithFormat('this year', undefined)).toBe('2026-12-31 00:00:00');

      vi.setSystemTime(new Date(2024, 0, 31, 12));
      expect(parseDateTimeWithFormat('in 1 month', undefined)).toBe('2024-02-29 00:00:00');
      expect(parseDateTimeWithFormat('1 month ago', undefined)).toBe('2023-12-31 00:00:00');
      expect(parseDateTimeWithFormat('in 1.5 months', undefined)).toBe('2024-03-14 00:00:00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts date-qualified named times and natural date meridian aliases', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat('noon', undefined)).toBeUndefined();
      expect(parseDateTimeWithFormat('midnight', undefined)).toBeUndefined();
      expect(parseDateTimeWithFormat('tonight', undefined)).toBeUndefined();
      expect(parseDateTimeWithFormat('tomorrow noon', undefined)).toBe('2026-07-14 12:00:00');
      expect(parseDateTimeWithFormat('noon tomorrow', undefined)).toBe('2026-07-14 12:00:00');
      expect(parseDateTimeWithFormat('tomorrow at midnight', undefined)).toBe(
        '2026-07-14 00:00:00',
      );
      expect(parseDateTimeWithFormat('tomorrow tonight', undefined)).toBe('2026-07-14 21:00:00');
      expect(parseDateTimeWithFormat('tomorrow afternoon', undefined)).toBe('2026-07-14 13:00:00');
      expect(parseDateTimeWithFormat('tomorrow lunch', undefined)).toBe('2026-07-14 12:00:00');
      expect(parseDateTimeWithFormat('tomorrow morning', undefined)).toBe('2026-07-14 06:00:00');
      expect(parseDateTimeWithFormat('tomorrow breakfast', undefined)).toBe('2026-07-14 08:00:00');
      expect(parseDateTimeWithFormat('tomorrow dinner', undefined)).toBe('2026-07-14 19:00:00');
      expect(parseDateTimeWithFormat('tomorrow evening', undefined)).toBe('2026-07-14 18:00:00');
      expect(parseDateTimeWithFormat('tomorrow night', undefined)).toBe('2026-07-14 21:00:00');
      expect(parseDateTimeWithFormat('tomorrow eod', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('next Friday noon', undefined)).toBe('2026-07-24 12:00:00');
      expect(parseDateTimeWithFormat('in 2 days noon', undefined)).toBe('2026-07-15 12:00:00');
      expect(parseDateTimeWithFormat('tomorrow 5p', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('tomorrow 5 p', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('tomorrow at 6:30a', undefined)).toBe('2026-07-14 06:30:00');
      expect(parseDateTimeWithFormat('tomorrow 5 p.m.', undefined)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('infers and formats natural date relative dates like this package', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      const rows = [['tomorrow', 'next Friday', 'yesterday', 'tomorrow 5pm']];
      const types = inferTypedColumnTypes(rows, 4);
      expect(types).toEqual(['date', 'date', 'datetime', 'datetime']);
      expect(formatTypedCsvRows(rows, types, { datetimeSeparator: 'T' })).toEqual([
        ['0001-01-02', '0001-01-12', '2026-07-12T00:00:00', '2026-07-14T17:00:00'],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("uses natural date's two-digit natural-year pivot", () => {
    expect(parseDateWithFormat('1/2/49', undefined)).toBe('2049-01-02');
    expect(parseDateWithFormat('1/2/50', undefined)).toBe('1950-01-02');
    expect(parseDateWithFormat('1/2/99', undefined)).toBe('1999-01-02');
    expect(parseDateTimeWithFormat('1/2/50 03:04:05', undefined)).toBe('1950-01-02 03:04:05');
    expect(formatTypedCsvCell('1/2/68', 'date')).toBe('1968-01-02');
    expect(formatTypedCsvCell('1/2/68 03:04:05', 'datetime')).toBe('1968-01-02 03:04:05');
  });

  it('uses supported whitespace for Date, DateTime, natural dates, and strptime', () => {
    for (const whitespace of ['\u001c', '\u001d', '\u001e', '\u001f', '\u0085']) {
      expect(parseDateWithFormat(`${whitespace}2024-01-02${whitespace}`, undefined)).toBe(
        '2024-01-02',
      );
      expect(
        parseDateTimeWithFormat(`${whitespace}2024-01-02T03:04:05${whitespace}`, undefined),
      ).toBe('2024-01-02 03:04:05');
    }
    expect(parseDateWithFormat('January\u001c1,\u00852024', undefined)).toBe('2024-01-01');
    expect(parseDateWithFormat('\u001c2024\u008501\u001f02\u001d', '%Y %m %d')).toBe('2024-01-02');
    expect(inferTypedColumnTypes([['\u001c2024-01-02\u001f']], 1)).toEqual(['date']);
    expect(inferTypedColumnTypes([['\u00852024-01-02T03:04:05\u0085']], 1)).toEqual(['datetime']);
    expect(parseDateWithFormat('\uFEFF2024-01-02\uFEFF', undefined)).toBeUndefined();
    expect(parseDateTimeWithFormat('\uFEFF2024-01-02T03:04:05\uFEFF', undefined)).toBeUndefined();
    expect(parseDateWithFormat('January\uFEFF1, 2024', undefined)).toBeUndefined();
    expect(parseDateWithFormat('2024\uFEFF01\uFEFF02', '%Y %m %d')).toBeUndefined();
  });

  it('uses datetime.strptime defaults and 12-hour semantics', () => {
    expect(parseDateWithFormat('02/03', '%m/%d')).toBe('1900-02-03');
    expect(parseDateWithFormat('2/3', '%m/%d')).toBe('1900-02-03');
    expect(parseDateWithFormat('2020', '%Y')).toBe('2020-01-01');
    expect(parseDateTimeWithFormat('2020-01-02 12:03', '%Y-%m-%d %I:%M')).toBe(
      '2020-01-02 00:03:00',
    );
  });

  it('parses explicit natural-language dates and rejects partial or impossible dates', () => {
    expect(parseDateWithFormat('January 5th, 1984', undefined)).toBe('1984-01-05');
    expect(parseDateWithFormat('Feb 29 2020', undefined)).toBe('2020-02-29');
    expect(parseDateWithFormat('2 January 2020', undefined)).toBe('2020-01-02');
    expect(parseDateWithFormat('Jax 2, 2020', undefined)).toBeUndefined();
    expect(parseDateWithFormat('02/29/2019', undefined)).toBeUndefined();
    expect(parseDateWithFormat('2020-02-30', undefined)).toBeUndefined();
    expect(parseDateWithFormat('2020-01-02 03:04:05', undefined)).toBeUndefined();
    expect(parseDateWithFormat('quack', undefined)).toBeUndefined();
  });

  it.each([
    ['de_DE', '31. Dezember 2024'],
    ['en_AU', '31/12/2024'],
    ['es', '31 diciembre 2024'],
    ['fr_FR', '31 décembre 2024'],
    ['nl_NL', '31-12-2024'],
    ['pt_BR', '31 dezembro 2024'],
    ['ru_RU', '31 декабря 2024'],
  ])('parses pinned natural date fixed dates for %s', (dateLocale, value) => {
    expect(parseDateWithFormat(value, undefined, dateLocale)).toBe('2024-12-31');
    expect(parseDateWithFormat(`${value} trailing`, undefined, dateLocale)).toBeUndefined();
  });

  it.each([
    ['de_DE', '31 Dezember 2024 18:30'],
    ['fr_FR', '31 décembre 2024 18h30'],
    ['ru_RU', '31.12.2024 18:30'],
  ])('parses pinned natural date clocks for %s', (dateLocale, value) => {
    expect(parseDateTimeWithFormat(value, undefined, dateLocale)).toBe('2024-12-31 18:30:00');
  });

  it.each([
    ['de_DE', 'morgen', '0001-01-02'],
    ['fr_FR', 'dans deux jours', '0001-01-03'],
    ['nl_NL', 'overmorgen', '0001-01-03'],
    ['ru_RU', 'после 2 дней', '0001-01-03'],
  ])('uses localized fixed-source relative dates for %s', (dateLocale, value, expected) => {
    expect(parseDateWithFormat(value, undefined, dateLocale)).toBe(expected);
  });

  it('preserves pinned locale inheritance and exact-ID fallback', () => {
    expect(parseDateWithFormat('tomorrow', undefined, 'es')).toBe('0001-01-02');
    expect(parseDateWithFormat('mañana', undefined, 'es')).toBeUndefined();
    expect(parseDateWithFormat('tomorrow', undefined, 'pt_BR')).toBe('0001-01-02');
    expect(parseDateWithFormat('amanhã', undefined, 'pt_BR')).toBeUndefined();
    expect(parseDateWithFormat('tomorrow', undefined, 'de_DE')).toBeUndefined();
    expect(parseDateWithFormat('December 31 2024', undefined, 'es_ES')).toBe('2024-12-31');
    expect(parseDateWithFormat('31 diciembre 2024', undefined, 'es_ES')).toBeUndefined();
  });

  it('keeps command number locale separate from direct Typed date locale', () => {
    const value = '31 décembre 2024';
    expect(inferTypedColumnTypes([[value]], 1, { locale: 'fr_FR' })).toEqual(['text']);
    expect(inferTypedColumnTypes([[value]], 1, { dateLocale: 'fr_FR' })).toEqual(['date']);
    expect(formatTypedCsvCell(value, 'date', { dateLocale: 'fr_FR' })).toBe('2024-12-31');
  });

  it('matches signed and compound natural date unit arithmetic', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateWithFormat('1 day 2 weeks', undefined)).toBe('0001-01-16');
      expect(parseDateWithFormat('-1 day 2 weeks', undefined)).toBe('0001-01-15');
      expect(parseDateWithFormat('-1 month 2 weeks', undefined)).toBe('0001-01-15');
      expect(parseDateWithFormat('-one day', undefined)).toBe('0001-01-01');
      expect(parseDateTimeWithFormat('1 day 2 weeks', undefined)).toBe('2026-07-28 00:00:00');
      expect(parseDateTimeWithFormat('-1 month 2 weeks', undefined)).toBe('2026-06-27 00:00:00');
      expect(parseDateTimeWithFormat('-one day', undefined)).toBe('2026-07-13 00:00:00');
      expect(parseDateTimeWithFormat('-1 day 2 hours', undefined)).toBe('2026-07-12 02:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours 30 minutes 5 seconds', undefined)).toBe(
        '2026-07-14 02:30:05',
      );
      expect(parseDateTimeWithFormat('in 1 day 2 hours', undefined)).toBe('2026-07-14 02:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours ago', undefined)).toBe('2026-07-13 22:00:00');
      expect(parseDateTimeWithFormat('1.5 months 2 hours', undefined)).toBe('2026-08-28 14:00:00');
      expect(parseDateTimeWithFormat('1 day 1.5 seconds', undefined)).toBe('2026-07-14 00:00:01');
      expect(parseDateWithFormat('1 day 2 hours', undefined)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("matches natural date's position-sensitive relative modifiers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateWithFormat('before 2 days', undefined)).toBe('0001-01-03');
      expect(parseDateTimeWithFormat('1 day 2 hours before', undefined)).toBe(
        '2026-07-13 22:00:00',
      );
      expect(parseDateTimeWithFormat('in 2 days ago', undefined)).toBe('2026-07-11 00:00:00');
      expect(parseDateTimeWithFormat('last 1 day 2 hours', undefined)).toBe('2026-07-14 02:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours last', undefined)).toBe('2026-07-13 22:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours this', undefined)).toBe('2026-07-14 00:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours ago', undefined, 'es')).toBe(
        '2026-07-14 00:00:00',
      );
      expect(parseDateWithFormat('2 jours plus tard', undefined, 'fr_FR')).toBe('0001-01-01');
      expect(parseDateTimeWithFormat('1 jour 2 heures plus tard', undefined, 'fr_FR')).toBe(
        '2026-07-14 00:00:00',
      );
      expect(parseDateTimeWithFormat('1 tag 2 stunden before', undefined, 'de_DE')).toBe(
        '2026-07-14 00:00:00',
      );
      expect(parseDateTimeWithFormat('1 dag 2 uren voor', undefined, 'nl_NL')).toBe(
        '2026-07-14 00:00:00',
      );
      expect(parseDateTimeWithFormat('1 день 2 часа назад', undefined, 'ru_RU')).toBe(
        '2026-07-13 22:00:00',
      );
      expect(parseDateTimeWithFormat('in 2 dias', undefined, 'pt_BR')).toBe('2026-07-15 00:00:00');
      expect(parseDateTimeWithFormat('before 2 dias', undefined, 'pt_BR')).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('composes absolute and relative date anchors with unit sequences', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat('31 December 2024 2 hours', undefined)).toBe(
        '2024-12-31 02:00:00',
      );
      expect(parseDateTimeWithFormat('2 hours 31 December 2024', undefined)).toBe(
        '2024-12-31 02:00:00',
      );
      expect(parseDateTimeWithFormat('31 décembre 2024 2 heures', undefined, 'fr_FR')).toBe(
        '2024-12-31 02:00:00',
      );
      expect(parseDateWithFormat('31 December 2024 2 days', undefined)).toBe('2024-12-31');
      expect(parseDateWithFormat('31 December 2024 2 hours', undefined)).toBeUndefined();

      expect(parseDateTimeWithFormat('tomorrow 2 hours', undefined)).toBe('2026-07-14 09:00:00');
      expect(parseDateTimeWithFormat('2 hours tomorrow', undefined)).toBe('2026-07-14 09:00:00');
      expect(parseDateTimeWithFormat('tomorrow 2 days', undefined)).toBe('2026-07-16 00:00:00');
      expect(parseDateTimeWithFormat('demain 2 heures', undefined, 'fr_FR')).toBe(
        '2026-07-14 09:00:00',
      );
      expect(parseDateTimeWithFormat('Friday 2 hours', undefined)).toBe('2026-07-17 02:00:00');
      expect(parseDateTimeWithFormat('Friday 1 day 2 hours', undefined)).toBe(
        '2026-07-14 02:00:00',
      );
      expect(parseDateTimeWithFormat('next Friday 2 hours', undefined)).toBe('2026-07-24 11:00:00');
      expect(parseDateTimeWithFormat('prochain vendredi 2 heures', undefined, 'fr_FR')).toBe(
        '2026-07-17 11:00:00',
      );
      expect(parseDateTimeWithFormat('next day 2 hours', undefined)).toBe('2026-07-14 11:00:00');
      expect(parseDateWithFormat('tomorrow 2 hours', undefined)).toBeUndefined();
      expect(parseDateWithFormat('yesterday 2 hours', undefined)).toBeUndefined();
      expect(parseDateWithFormat('last month 2 hours', undefined)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('composes natural date end-of-day/month/year modifiers with units', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat('eod 1 day 2 hours', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours eod', undefined)).toBe('2026-07-14 17:00:00');
      expect(parseDateTimeWithFormat('eom 1 day 2 hours', undefined)).toBe('2026-07-31 11:00:00');
      expect(parseDateTimeWithFormat('eom 1 day', undefined)).toBe('2026-07-31 00:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours eom', undefined)).toBe('2026-08-01 11:00:00');
      expect(parseDateTimeWithFormat('eoy 1 day 2 hours', undefined)).toBe('2026-12-31 11:00:00');
      expect(parseDateTimeWithFormat('1 day 2 hours eoy', undefined)).toBe('2027-01-01 11:00:00');
      expect(parseDateWithFormat('eom 2 hours', undefined)).toBe('0001-01-31');
      expect(parseDateWithFormat('eom 1 day 2 hours', undefined)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['de_DE', '1 tag 1,5 stunden', '2026-07-14 01:30:00'],
    ['en_AU', '1 day 30 minutes 5 seconds', '2026-07-14 00:30:05'],
    ['es', '1 day 2 hours', '2026-07-14 02:00:00'],
    ['fr_FR', '1 jour 30 minutes 5 secondes', '2026-07-14 00:30:05'],
    ['nl_NL', '1 dag 1,5 uren', '2026-07-14 01:30:00'],
    ['pt_BR', '1 dia 30 minuto 5 segundo', '2026-07-14 00:30:05'],
    ['ru_RU', '1 день 30 минут 5 секунд', '2026-07-14 00:30:05'],
  ])('parses source-proven localized compound units for %s', (dateLocale, value, expected) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 6, 13, 12));
    try {
      expect(parseDateTimeWithFormat(value, undefined, dateLocale)).toBe(expected);
      expect(parseDateWithFormat(value, undefined, dateLocale)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['2 hours', '+2 days', '1 day, 2 hours', '1 day -2 hours', '2h30m', 'oneday'])(
    'rejects natural date expressions Typed cannot cast: %s',
    (value) => {
      expect(parseDateWithFormat(value, undefined)).toBeUndefined();
      expect(parseDateTimeWithFormat(value, undefined)).toBeUndefined();
    },
  );

  it('preserves incomplete pt_BR unit aliases', () => {
    expect(parseDateTimeWithFormat('1 dia 2 minutos', undefined, 'pt_BR')).toBeUndefined();
  });

  it('parses ISO and natural datetimes, including fractions and offsets', () => {
    expect(parseDateTimeWithFormat('2020-01-02', undefined)).toBe('2020-01-02 00:00:00');
    expect(parseDateTimeWithFormat('2011-02-17T06:30', undefined)).toBe('2011-02-17 06:30:00');
    expect(parseDateTimeWithFormat('2011-02-17 6:30', undefined)).toBe('2011-02-17 06:30:00');
    expect(parseDateTimeWithFormat('2011-02-17T06:30:00.1', undefined)).toBe(
      '2011-02-17 06:30:00.100000',
    );
    expect(parseDateTimeWithFormat('2011-02-17T06:30:00.1234567', undefined)).toBe(
      '2011-02-17 06:30:00.123456',
    );
    expect(parseDateTimeWithFormat('2011-02-17T06:30:00Z', undefined)).toBe(
      '2011-02-17 06:30:00+00:00',
    );
    expect(parseDateTimeWithFormat('2011-02-17T06:30:00+0230', undefined)).toBe(
      '2011-02-17 06:30:00+02:30',
    );
    expect(parseDateTimeWithFormat('2011-02-17T06:30:00-00:00', undefined)).toBe(
      '2011-02-17 06:30:00+00:00',
    );
    expect(parseDateTimeWithFormat('3/1/1994 12:30 PM', undefined)).toBe('1994-03-01 12:30:00');
    expect(parseDateTimeWithFormat('3/1/1994 12:30 AM', undefined)).toBe('1994-03-01 00:30:00');
    expect(parseDateTimeWithFormat('January 5th, 1984 22:37', undefined)).toBe(
      '1984-01-05 22:37:00',
    );
    expect(parseDateTimeWithFormat('January 5th, 1984 24:00', undefined)).toBeUndefined();
    expect(parseDateTimeWithFormat('January 5th, 1984 00:00 AM', undefined)).toBeUndefined();
    expect(parseDateTimeWithFormat('2011-02-17T24:00:00', undefined)).toBeUndefined();
  });

  it('supports common strptime directives and validates every field', () => {
    expect(parseDateWithFormat('01-Feb-2020', '%d-%b-%Y')).toBe('2020-02-01');
    expect(parseDateWithFormat('01-February-2020', '%d-%B-%Y')).toBe('2020-02-01');
    expect(parseDateWithFormat('01/02/68', '%m/%d/%y')).toBe('2068-01-02');
    expect(parseDateWithFormat('01/02/69', '%m/%d/%y')).toBe('1969-01-02');
    expect(parseDateWithFormat('2020-366', '%Y-%j')).toBe('2020-12-31');
    expect(parseDateWithFormat('2019-366', '%Y-%j')).toBe('2020-01-01');
    expect(parseDateWithFormat('2020-367', '%Y-%j')).toBeUndefined();
    expect(parseDateWithFormat('2020 % 02', '%Y %% %m')).toBe('2020-02-01');
    expect(parseDateWithFormat('2020   02', '%Y  %m')).toBe('2020-02-01');
    expect(parseDateWithFormat('2020 ', '%Y ')).toBeUndefined();
    expect(parseDateTimeWithFormat('2020-1-2 3:4:5.1 PM +0230', '%Y-%m-%d %I:%M:%S.%f %p %z')).toBe(
      '2020-01-02 15:04:05.100000+02:30',
    );
    expect(parseDateTimeWithFormat('2020-01-02 12:03 AM Z', '%Y-%m-%d %I:%M %p %z')).toBe(
      '2020-01-02 00:03:00+00:00',
    );

    expect(parseDateWithFormat('20', '%Y')).toBeUndefined();
    expect(parseDateWithFormat('0000-01-01', '%Y-%m-%d')).toBeUndefined();
    expect(parseDateWithFormat('2020-13-01', '%Y-%m-%d')).toBeUndefined();
    expect(parseDateWithFormat('2020-01-01 99:99', '%Y-%m-%d %H:%M')).toBeUndefined();
    expect(parseDateTimeWithFormat('2020-01-02 00:03 AM', '%Y-%m-%d %I:%M %p')).toBeUndefined();
    expect(parseDateTimeWithFormat('2020-01-02 +2460', '%Y-%m-%d %z')).toBeUndefined();
    expect(parseDateTimeWithFormat('2020-01-02', '%Y-%Q-%d')).toBeUndefined();
    expect(parseDateTimeWithFormat('2020', '%Y%')).toBeUndefined();
    expect(parseDateTimeWithFormat('anything', '')).toBeUndefined();
  });

  it('formats all inferred cell types and pads missing row values', () => {
    expect(
      formatTypedCsvRows(
        [['yes', '$001.20', '2 days, 4:13:02', 'January 5th, 1984', '2020-01-02', 'x']],
        ['boolean', 'number', 'timedelta', 'date', 'datetime', 'text', 'text'],
        { datetimeSeparator: 'T' },
      ),
    ).toEqual([['True', '1.20', '2 days, 4:13:02', '1984-01-05', '2020-01-02T00:00:00', 'x', '']]);

    expect(formatTypedCsvCell('null', 'text')).toBe('');
    expect(formatTypedCsvCell('no', 'boolean')).toBe('False');
    expect(formatTypedCsvCell('not a date', 'date')).toBe('not a date');
    expect(formatTypedCsvCell('not a datetime', 'datetime')).toBe('not a datetime');
  });
});
