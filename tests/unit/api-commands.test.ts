import { describe, expect, it } from 'vitest';

import { collectCliStreamResult } from '@cli/run';

import { RequiredHeaderError } from '../../src/api/cli.js';
import * as commands from '../../src/api/commands.js';

const context = { cwd: process.cwd(), env: process.env, stdin: 'name,value\na,1\n' };

describe('public command handlers', () => {
  it('exports every supported command handler', () => {
    expect(Object.keys(commands).sort()).toEqual(
      [
        'csvclean',
        'csvcleanStream',
        'csvcut',
        'csvcutStream',
        'csvdedupe',
        'csvdedupeStream',
        'csvdiff',
        'csvformat',
        'csvformatStream',
        'csvgrep',
        'csvgrepStream',
        'csvjoin',
        'csvjs',
        'csvjson',
        'csvjsonStream',
        'csvlook',
        'csvsort',
        'csvsql',
        'csvstack',
        'csvstackStream',
        'csvstat',
        'in2csv',
        'in2csvStream',
        'sql2csv',
        'sql2csvStream',
      ].sort(),
    );
  });

  it('invokes buffered handlers without process side effects', async () => {
    expect(await commands.csvcut(['-c', 'name'], context)).toEqual({
      exitCode: 0,
      stdout: 'name\na\n',
      stderr: '',
    });
  });

  it('maps csvstat domain errors to exit code one', async () => {
    expect(await commands.csvstat(['-c', 'missing', '-y', '0'], context)).toEqual({
      exitCode: 1,
      stdout: '',
      stderr:
        "Column 'missing' is invalid. It is neither an integer nor a column name. Column names are: 'name', 'value'\n",
    });
  });

  it('exposes catchable RequiredHeaderError values to programmatic callers', async () => {
    await expect(commands.csvcut(['--no-header-row', '--names'], context)).rejects.toBeInstanceOf(
      RequiredHeaderError,
    );
  });

  it('falls back to floating deviation above the exact decimal scale limit', async () => {
    const fractional = `${'0'.repeat(100)}1`;
    const result = await commands.csvstat(['--stdev', '-c', 'value', '-y', '0'], {
      ...context,
      stdin: `value\n1.${fractional}\n2.${fractional}\n`,
    });
    expect(result).toEqual({ exitCode: 0, stdout: '0.707\n', stderr: '' });
  });

  it('invokes streaming handlers through the public contract', async () => {
    expect(await collectCliStreamResult(commands.csvcutStream(['-c', 'value'], context))).toEqual({
      exitCode: 0,
      stdout: 'value\n1\n',
      stderr: '',
    });
  });
});
