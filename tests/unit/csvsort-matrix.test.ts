import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvsort } from '@cli/commands/csvsort';

import { runCommand } from '../helpers/run-command.js';

const sort = (args: string[], stdin: string) =>
  runCommand(csvsort, ['-y', '0', ...args], { stdin });

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('csvsort comparison matrix', () => {
  it('keeps equivalent infinity spellings in source order around finite values', async () => {
    const output = await sort(
      ['-c', 'value'],
      'value,id\nInfinity,first\n-Infinity,lower\n+Infinity,second\n0,zero\n',
    );
    expect(output).toEqual({
      exitCode: 0,
      stdout: 'value,id\n-Infinity,lower\n0,zero\nInfinity,first\nInfinity,second\n',
      stderr: '',
    });
  });
  it('rejects names with headerless input and preserves a requested BOM', async () => {
    const output = await sort(['--names', '--no-header-row', '--add-bom'], 'a,b\n');
    expect(output.exitCode).toBe(1);
    expect(output.stdout).toBe('\uFEFF');
    expect(output.stderr).toContain('You cannot use --no-header-row');

    const withoutBom = await sort(['--names', '--no-header-row'], 'a,b\n');
    expect(withoutBom.stdout).toBe('');
  });

  it('prints zero-based names with a BOM', async () => {
    const output = await sort(['--names', '--zero', '--add-bom'], 'first,second\n1,2\n');
    expect(output).toEqual({
      exitCode: 0,
      stdout: '\uFEFF  0: first\n  1: second\n',
      stderr: '',
    });
  });

  it('sorts text case-insensitively, stably, and in reverse', async () => {
    const input = 'value,id\nb,1\nA,2\na,3\nb,4\n';
    const forward = await sort(['-c', 'value', '--ignore-case', '--no-inference'], input);
    expect(forward.stdout).toBe('value,id\nA,2\na,3\nb,1\nb,4\n');

    const reverse = await sort(
      ['-c', 'value', '--ignore-case', '--reverse', '--no-inference'],
      input,
    );
    expect(reverse.stdout).toBe('value,id\nb,1\nb,4\nA,2\na,3\n');
  });

  it('sorts booleans and keeps null-like values last', async () => {
    const output = await sort(
      ['-c', 'value', '--null-value', 'NA'],
      'value\nNA\nTrue\nFalse\nTRUE\nFALSE\n',
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toBe('value\nFalse\nFalse\nTrue\nTrue\n""\n');
  });

  it('sorts durations and falls back to text for invalid parsed durations', async () => {
    const output = await sort(['-c', 'duration'], 'duration\n1:00\n:30\n2 days\n');
    expect(output.stdout).toBe('duration\n0:00:30\n0:01:00\n"2 days, 0:00:00"\n');

    const text = await sort(['-c', 'duration', '--no-inference'], 'duration\ninvalid\n1:00\n:30\n');
    expect(text.stdout).toBe('duration\n1:00\n:30\ninvalid\n');
  });

  it('sorts dates and timezone-aware datetimes', async () => {
    const dates = await sort(['-c', 'value'], 'value\n2024-12-01\n2023-01-02\n');
    expect(dates.stdout).toBe('value\n2023-01-02\n2024-12-01\n');

    const datetimes = await sort(
      ['-c', 'value'],
      'value\n2024-01-01T01:00:00+01:00\n2024-01-01T00:30:00Z\n',
    );
    expect(datetimes.stdout).toBe('value\n2024-01-01T01:00:00+01:00\n2024-01-01T00:30:00+00:00\n');
  });

  it('rejects comparisons between aware and naive datetimes', async () => {
    const output = await sort(
      ['-c', 'value', '--add-bom'],
      'value\n2024-01-01T00:00:00Z\n2024-01-01T00:00:00\n',
    );
    expect(output.exitCode).toBe(1);
    expect(output.stdout).toBe('\uFEFF');
    expect(output.stderr).toContain("can't compare offset-naive and offset-aware datetimes");
  });

  it('sorts exact decimals, infinities, signs, scales, and zeros', async () => {
    const output = await sort(
      ['-c', 'value'],
      'value\nInfinity\n-Infinity\n0\n-0\n-1e2\n-1.5\n1.4\n1.50\n1.500\n1e2\n',
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toBe(
      'value\n-Infinity\n-1E+2\n-1.5\n0\n-0\n1.4\n1.50\n1.500\n1E+2\nInfinity\n',
    );
  });

  it('handles missing cells, line numbers, and multiple sort columns', async () => {
    const output = await sort(
      ['-c', 'group,value', '--no-inference', '--linenumbers'],
      'group,value\nb,2\na,2\na,1\na\n',
    );
    expect(output.exitCode).toBe(0);
    expect(output.stdout).toBe('line_number,group,value\n1,a,1\n2,a,2\n3,a,\n4,b,2\n');
  });

  it('compares Unicode code points and prefix strings', async () => {
    const output = await sort(['-c', 'value', '--no-inference'], 'value\na😀\na\na😃\n😀\n');
    expect(output.stdout).toBe('value\na\na😀\na😃\n😀\n');
  });

  it('keeps equal null-like values stable', async () => {
    const output = await sort(
      ['-c', 'value', '--null-value', 'NA'],
      'value,id\nNA,first\nNA,second\n1,number\n',
    );
    expect(output.stdout).toBe('value,id\nTrue,number\n,first\n,second\n');
  });

  it('reports invalid Decimal comparisons with BOM-only output', async () => {
    const output = await sort(['-c', 'value', '--add-bom'], 'value\nNaN\n1\n');
    expect(output.exitCode).toBe(1);
    expect(output.stdout).toBe('\uFEFF');
    expect(output.stderr).toContain('decimal.InvalidOperation');
  });

  it('returns typed column lookup errors from the comparison block', async () => {
    const output = await sort(['-c', 'missing'], 'value\n1\n');
    expect(output.exitCode).toBe(1);
    expect(output.stdout).toBe('');
    expect(output.stderr).toContain("Column 'missing' is invalid");
  });

  it('sorts leading-dot decimals and negative-offset fractional datetimes', async () => {
    const decimals = await sort(['-c', 'value'], 'value\n.5\n.05\n5.\n');
    expect(decimals.stdout).toBe('value\n0.05\n0.5\n5\n');

    const datetimes = await sort(
      ['-c', 'value'],
      'value\n2024-01-01T00:00:00.1-01:00\n2024-01-01T00:30:00.000001Z\n',
    );
    expect(datetimes.stdout).toBe(
      'value\n2024-01-01T00:30:00.000001+00:00\n2024-01-01T00:00:00.100000-01:00\n',
    );
  });

  it('uses file input without stdin sniffing', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csvsort-matrix-'));
    directories.push(directory);
    const path = join(directory, 'input.csv');
    await writeFile(path, 'value\nb\na\n');
    const output = await runCommand(csvsort, ['-y', '0', '-c', 'value', path], {
      cwd: directory,
    });
    expect(output.stdout).toBe('value\na\nb\n');
  });

  it('covers equal temporal values, astral prefixes, padded decimals, and finite infinity sides', async () => {
    const datetimes = await sort(
      ['-c', 'value'],
      'value,id\n2024-01-01T00:00:00Z,a\n2024-01-01T00:00:00Z,b\n',
    );
    expect(datetimes.stdout).toContain('2024-01-01T00:00:00+00:00,a');

    const text = await sort(['-c', 'value', '--no-inference'], 'value\n😀b\n😀a\n😀\n');
    expect(text.stdout).toBe('value\n😀\n😀a\n😀b\n');

    const decimals = await sort(['-c', 'value'], 'value\n1.3\n1.20\n1.2\nInfinity\n2\n-0\n0\n');
    expect(decimals.stdout).toBe('value\n-0\n0\n1.20\n1.2\n1.3\n2\nInfinity\n');
  });
});
