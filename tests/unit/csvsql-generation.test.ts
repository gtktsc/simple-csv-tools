import { describe, expect, it } from 'vitest';

import { csvsql } from '@cli/commands/csvsql';

import { runCommand } from '../helpers/run-command.js';

const typedCsv = [
  'flag,amount,duration,day,stamp,note',
  'true,1.230,1:02:03,2024-01-02,2024-01-02T03:04:05,hello',
  "false,2e-2,0:30:00,2024-02-03,2024-02-03 04:05:06,O'Reilly",
  '',
].join('\n');

describe('csvsql SQL generation', () => {
  it.each([
    {
      dialect: 'postgresql',
      expected: [
        'flag BOOLEAN NOT NULL',
        'amount DECIMAL NOT NULL',
        'duration INTERVAL NOT NULL',
        'day DATE NOT NULL',
        'stamp TIMESTAMP WITHOUT TIME ZONE',
        'note VARCHAR NOT NULL',
      ],
    },
    {
      dialect: 'oracle',
      expected: [
        'flag BOOLEAN NOT NULL',
        'amount DECIMAL(38, 2) NOT NULL',
        'duration INTERVAL DAY TO SECOND NOT NULL',
        'day DATE NOT NULL',
        'stamp TIMESTAMP',
        'note VARCHAR NOT NULL',
      ],
    },
    {
      dialect: 'mssql',
      expected: [
        'flag BIT NOT NULL',
        'amount DECIMAL(38, 2) NOT NULL',
        'duration DATETIME NOT NULL',
        'day DATE NOT NULL',
        'stamp DATETIME NULL',
        'note VARCHAR(max) NOT NULL',
      ],
    },
    {
      dialect: 'mysql',
      expected: [
        'flag BOOL NOT NULL',
        'amount DECIMAL(38, 2) NOT NULL',
        'duration DATETIME NOT NULL',
        'day DATE NOT NULL',
        'stamp TIMESTAMP NULL',
        'note VARCHAR(8) NOT NULL',
      ],
    },
    {
      dialect: 'sqlite',
      expected: [
        'flag BOOLEAN NOT NULL',
        'amount FLOAT NOT NULL',
        'duration DATETIME NOT NULL',
        'day DATE NOT NULL',
        'stamp TIMESTAMP',
        'note VARCHAR NOT NULL',
      ],
    },
  ])('emits $dialect types and nullability', async ({ dialect, expected }) => {
    const result = await runCommand(csvsql, ['--dialect', dialect, '--tables', 'typed'], {
      stdin: typedCsv,
    });

    expect(result.exitCode).toBe(0);
    for (const fragment of expected) {
      expect(result.stdout).toContain(fragment);
    }
  });

  it.each([
    { dialect: 'postgresql', expected: '"user"' },
    { dialect: 'oracle', expected: '"user"' },
    { dialect: 'mysql', expected: '`select```' },
    { dialect: 'mssql', expected: '[select]]]' },
  ])('quotes reserved and escaped $dialect identifiers', async ({ dialect, expected }) => {
    const header = dialect === 'mysql' ? 'select`' : dialect === 'mssql' ? 'select]' : 'user';
    const result = await runCommand(
      csvsql,
      ['--dialect', dialect, '--tables', 'Order', '--db-schema', 'Reporting'],
      { stdin: `${header}\nvalue\n` },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain(expected);
    expect(result.stdout).toContain(
      dialect === 'mysql'
        ? '`Reporting`.`Order`'
        : dialect === 'mssql'
          ? '[Reporting].[Order]'
          : '"Reporting"."Order"',
    );
  });

  it('omits constraints and rejects unbounded MySQL VARCHAR', async () => {
    const result = await runCommand(
      csvsql,
      ['--dialect', 'mysql', '--no-constraints', '--tables', 'items'],
      { stdin: 'name\nalpha\n' },
    );

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('VARCHAR requires a length on dialect mysql');
  });

  it('generates unconstrained MySQL numeric columns', async () => {
    const result = await runCommand(
      csvsql,
      ['--dialect', 'mysql', '--no-constraints', '--tables', 'metrics'],
      { stdin: 'id,amount\n2,3.5\n' },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('id DECIMAL');
    expect(result.stdout).toContain('amount DECIMAL');
    expect(result.stdout).not.toContain('NOT NULL');
  });

  it('reports a missing UNIQUE constraint column', async () => {
    const result = await runCommand(
      csvsql,
      ['--unique-constraint', 'missing', '--tables', 'items'],
      { stdin: 'id\n1\n' },
    );

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('ConstraintColumnNotFoundError');
    expect(result.stderr).toContain("no column named 'missing'");
  });

  it('emits no newline or BOM for empty input', async () => {
    const result = await runCommand(csvsql, ['--add-bom', '-y', '0'], { stdin: '' });

    expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });

  it('preserves ragged missing values as nullable columns', async () => {
    const result = await runCommand(csvsql, ['--tables', 'items'], {
      stdin: 'id,note\n1\n2,hello\n',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('id DECIMAL NOT NULL');
    expect(result.stdout).toContain('note VARCHAR');
    expect(result.stdout).not.toContain('note VARCHAR NOT NULL');
  });

  it('generates numeric DDL for non-finite decimals', async () => {
    const result = await runCommand(csvsql, ['--tables', 'metrics'], {
      stdin: 'amount\nInfinity\n',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('amount DECIMAL NOT NULL');
  });

  it('does not apply database engine options while only generating DDL', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--dialect',
        'oracle',
        '--engine-option',
        'thick_mode',
        'True',
        '-y',
        '0',
        '--tables',
        'items',
      ],
      { stdin: 'id\n2\n' },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('CREATE TABLE items');
  });
});
