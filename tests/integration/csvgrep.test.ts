import { describe, expect, it } from 'vitest';

import { csvgrep } from '@cli/commands/csvgrep';

import { fixturePath, runCommand } from '../helpers/run-command.js';

describe('csvgrep', () => {
  it('matches exact values', async () => {
    const result = await runCommand(csvgrep, ['-c', '1', '-m', '1', fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('a,b,c\n1,2,3\n');
  });

  it('matches unicode regex', async () => {
    const result = await runCommand(csvgrep, ['-c', '3', '-r', 'ʤ', fixturePath('test_utf8.csv')]);
    expect(result.stdout).toBe('foo,bar,baz\n4,5,ʤ\n');
  });

  it('rejects Python conditional groups as invalid JavaScript', async () => {
    const result = await runCommand(csvgrep, ['-c', 'value', '-r', '^(a)?(?(1)b|c)$'], {
      stdin: 'value\nab\nc\naa\n',
    });

    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'PatternError: invalid JavaScript regular expression: "^(a)?(?(1)b|c)$"\n',
    });
  });

  it('reports unsupported Bzip2 input using the CLI contract', async () => {
    const result = await runCommand(csvgrep, ['-c', '1', '-m', '1', fixturePath('dummy.csv.bz2')]);

    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'UnsupportedCompressionError: Bzip2 input is not supported\n',
    });
  });

  it('inverts matches', async () => {
    const result = await runCommand(csvgrep, [
      '-c',
      '1',
      '-i',
      '-m',
      'NO_MATCH',
      fixturePath('dummy.csv'),
    ]);
    expect(result.stdout).toBe('a,b,c\n1,2,3\n');
  });
});
