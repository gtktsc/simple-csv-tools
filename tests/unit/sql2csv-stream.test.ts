import { describe, expect, it } from 'vitest';

import { sql2csv, sql2csvStream } from '@cli/commands/sql2csv';
import { collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

describe('sql2csvStream', () => {
  it('matches buffered SQLite output while iterating result rows', async () => {
    const argv = ['--query', 'select 1 as value union all select 2 as value'];
    const context = { cwd: process.cwd(), env: {} };
    const [buffered, streamed] = await Promise.all([
      runCommand(sql2csv, argv, context),
      collectCliStreamResult(sql2csvStream(argv, context)),
    ]);

    expect(streamed).toEqual(buffered);
  });

  it('honors explicit stream_results values', async () => {
    const query = 'select 1 as value union all select 2 as value';
    const context = { cwd: process.cwd(), env: {} };
    const enabled = await collectCliStreamResult(
      sql2csvStream(['--execution-option', 'stream_results', 'True', '--query', query], context),
    );
    const disabled = await collectCliStreamResult(
      sql2csvStream(['--execution-option', 'stream_results', 'False', '--query', query], context),
    );

    expect(enabled).toEqual(disabled);
    expect(enabled.stdout).toBe('value\n1\n2\n');
  });

  it('does not emit a header for statements without result rows', async () => {
    const argv = ['--query', 'create table t (a integer)'];
    const context = { cwd: process.cwd(), env: {} };
    const [buffered, streamed] = await Promise.all([
      runCommand(sql2csv, argv, context),
      collectCliStreamResult(sql2csvStream(argv, context)),
    ]);

    expect(buffered).toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect(streamed).toEqual(buffered);
  });

  it.each([
    { args: ['--query', 'SELECT 1.0'], stdout: '1.0\n1.0\n' },
    { args: ['--query', 'SELECT 1e20'], stdout: '1e20\n1e+20\n' },
    {
      args: ['--query', 'SELECT 9007199254740993'],
      stdout: '9007199254740993\n9007199254740993\n',
    },
    { args: ['-H', '-l', '--query', 'SELECT 1'], stdout: 'line_number,1\n' },
    { args: ['-l', '--query', 'SELECT NULL'], stdout: 'line_number,NULL\n1,\n' },
  ])('preserves SQLite writer/scalar semantics for $args', async ({ args, stdout }) => {
    const context = { cwd: process.cwd(), env: {} };
    const [buffered, streamed] = await Promise.all([
      runCommand(sql2csv, args, context),
      collectCliStreamResult(sql2csvStream(args, context)),
    ]);

    expect(buffered).toEqual({ exitCode: 0, stdout, stderr: '' });
    expect(streamed).toEqual(buffered);
  });
});
