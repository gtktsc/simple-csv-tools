import { describe, expect, it } from 'vitest';

import { csvcut } from '@cli/commands/csvcut';

import { fixturePath, runCommand } from '../helpers/run-command.js';

describe('csvcut', () => {
  it('selects columns by index', async () => {
    const result = await runCommand(csvcut, ['-c', '1,3', fixturePath('dummy.csv')]);
    expect(result).toEqual({ exitCode: 0, stdout: 'a,c\n1,3\n', stderr: '' });
  });

  it('excludes columns', async () => {
    const result = await runCommand(csvcut, ['-C', '1,3', fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('b\n2\n');
  });

  it('prints names', async () => {
    const result = await runCommand(csvcut, ['-n', fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('  1: a\n  2: b\n  3: c\n');
  });

  it('generates headers for no-header rows', async () => {
    const result = await runCommand(csvcut, [
      '-c',
      '2',
      '--no-header-row',
      fixturePath('no_header_row.csv'),
    ]);
    expect(result.stdout).toBe('b\n2\n');
  });
});
