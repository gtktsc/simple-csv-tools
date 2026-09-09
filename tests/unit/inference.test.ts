import { describe, expect, it } from 'vitest';

import { csvjson } from '@cli/commands/csvjson';
import { csvsort } from '@cli/commands/csvsort';
import { csvsql } from '@cli/commands/csvsql';
import { csvstat } from '@cli/commands/csvstat';
import { inferTypedColumnTypes, parseTypedNumber } from '@services/inference/typed';
import { formatTypedLikeValue, inferTypedLikeValue } from '@services/inference/value-inference';

import { runCommand } from '../helpers/run-command.js';

describe('inferTypedLikeValue', () => {
  it('converts this package starter scalars', () => {
    expect(inferTypedLikeValue('True')).toBe(true);
    expect(inferTypedLikeValue('False')).toBe(false);
    expect(inferTypedLikeValue('12.5')).toBe(12.5);
    expect(inferTypedLikeValue('null')).toBeNull();
    expect(inferTypedLikeValue('hello')).toBe('hello');
  });

  it('keeps strings with no inference', () => {
    expect(inferTypedLikeValue('12.5', { noInference: true })).toBe('12.5');
    expect(inferTypedLikeValue('null', { noInference: true })).toBe('null');
  });

  it('keeps blanks when requested', () => {
    expect(inferTypedLikeValue('', { blanks: true })).toBe('');
  });

  it('formats inferred scalars as CSV-compatible text', () => {
    expect(formatTypedLikeValue(null)).toBe('');
    expect(formatTypedLikeValue(true)).toBe('true');
    expect(formatTypedLikeValue(12.5)).toBe('12.5');
    expect(formatTypedLikeValue('001')).toBe('001');
  });

  it('parses localized French numbers using Unicode grouping separators', () => {
    expect(parseTypedNumber('1\u202f234,50', { locale: 'fr_FR' })).toBe(1234.5);
    expect(parseTypedNumber('€1\u202f234,50%', { locale: 'fr_FR' })).toBe(1234.5);
  });

  it('serializes localized French numbers through csvjson', async () => {
    const result = await runCommand(csvjson, ['-L', 'fr_FR', '-y', '0'], {
      stdin: 'amount\n"1\u202f234,50"\n',
    });
    expect(result.stdout).toBe('[{"amount": 1234.5}]');
  });

  it('infers duration columns as TimeDelta', () => {
    expect(inferTypedColumnTypes([['1:02:03'], ['0:30:00']], 1)).toEqual(['timedelta']);
  });

  it('reports TimeDelta through csvstat', async () => {
    const result = await runCommand(csvstat, ['--type', '-y', '0'], {
      stdin: 'duration\n1:02:03\n0:30:00\n',
    });
    expect(result.stdout).toBe('TimeDelta\n');
  });

  it('sorts TimeDelta values by duration', async () => {
    const result = await runCommand(csvsort, ['-c', 'duration', '-y', '0'], {
      stdin: 'duration\n10:00\n2:00\n',
    });
    expect(result.stdout).toBe('duration\n0:02:00\n0:10:00\n');
  });

  it('maps TimeDelta to SQLite DATETIME in csvsql', async () => {
    const result = await runCommand(csvsql, ['-i', 'sqlite', '-y', '0'], {
      stdin: 'duration\n1:02:03\n',
    });
    expect(result.stdout).toContain('duration DATETIME NOT NULL');
  });
});
