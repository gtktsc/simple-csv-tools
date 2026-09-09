import { beforeEach, describe, expect, it, vi } from 'vitest';

import { csvsql } from '@cli/commands/csvsql';

import { runCommand } from '../helpers/run-command.js';

type MockCell = string | number | boolean | bigint | Date | Buffer | null;

type MockResult = {
  headers: string[];
  rows: MockCell[][];
};

type StatementsCall = {
  connectionString: string;
  engineOptions: unknown;
  statements: readonly string[];
};

type WorkflowCall = {
  queries: readonly string[];
} & StatementsCall;

type CsvsqlMockState = {
  sqliteAvailable: boolean;
  statementsCalls: StatementsCall[];
  workflowCalls: WorkflowCall[];
  workflowResult: MockResult | undefined;
};

const state = vi.hoisted<CsvsqlMockState>(() => ({
  sqliteAvailable: false,
  statementsCalls: [],
  workflowCalls: [],
  workflowResult: undefined,
}));

vi.mock('@adapters/sql/sqlite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/sql/sqlite')>();
  return {
    ...actual,
    loadNodeSqlite: () =>
      state.sqliteAvailable ? actual.loadNodeSqlite() : Promise.resolve(undefined),
  };
});

vi.mock('@adapters/sql/backends', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/sql/backends')>();
  return {
    ...actual,
    executeExternalSqlStatements: (
      connectionString: string,
      statements: readonly string[],
      engineOptions: unknown,
    ): Promise<void> => {
      state.statementsCalls.push({ connectionString, engineOptions, statements });
      return Promise.resolve();
    },
    executeExternalSqlWorkflow: (
      connectionString: string,
      statements: readonly string[],
      queries: readonly string[],
      engineOptions: unknown,
    ): Promise<MockResult | undefined> => {
      state.workflowCalls.push({ connectionString, engineOptions, queries, statements });
      return Promise.resolve(state.workflowResult);
    },
  };
});

beforeEach(() => {
  state.sqliteAvailable = false;
  state.statementsCalls = [];
  state.workflowCalls = [];
  state.workflowResult = undefined;
});

describe('csvsql external database orchestration', () => {
  it('forwards a MySQL create-and-insert transaction with native options', async () => {
    const result = await runCommand(
      csvsql,
      [
        '--db',
        'mysql://localhost/example',
        '--insert',
        '--tables',
        'select',
        '--prefix',
        'IGNORE',
        '-y',
        '0',
        '--min-col-len',
        '5',
        '--col-len-multiplier',
        '3',
        '--engine-option',
        'echo',
        'False',
      ],
      { stdin: 'name,amount,flag,missing\nabc,1.230,true,\nxy,2,false\n' },
    );

    expect(result).toEqual({ exitCode: 0, stdout: '', stderr: '' });
    expect(state.statementsCalls).toHaveLength(1);
    const call = state.statementsCalls[0];
    expect(call).toMatchObject({
      connectionString: 'mysql://localhost/example',
      engineOptions: {},
    });
    expect(call?.statements[0]).toContain('CREATE TABLE `select`');
    expect(call?.statements[0]).toContain('name VARCHAR(9) NOT NULL');
    expect(call?.statements[0]).toContain('amount DECIMAL(38, 2) NOT NULL');
    expect(call?.statements[1]).toContain('INSERT IGNORE INTO `select`');
    expect(call?.statements[1]).toContain("'abc', 1.230, TRUE, NULL");
    expect(call?.statements[2]).toContain("'xy', 2, FALSE, NULL");
  });

  it('uses MySQL TEXT after its safe VARCHAR length limit', async () => {
    const result = await runCommand(
      csvsql,
      ['--db', 'mysql://localhost/example', '--tables', 'large'],
      { stdin: `value\n${'x'.repeat(21_845)}\n` },
    );

    expect(result.exitCode).toBe(0);
    expect(state.statementsCalls[0]?.statements[0]).toContain('value TEXT NOT NULL');
  });

  it('quotes MSSQL identifiers and serializes native boolean literals', async () => {
    const result = await runCommand(
      csvsql,
      ['--db', 'mssql://localhost/example', '--insert', '--tables', 'select]'],
      { stdin: "flag,amount,note\nfalse,2,O'Reilly\ntrue,3,plain\n" },
    );

    expect(result.exitCode).toBe(0);
    expect(state.statementsCalls[0]?.statements[0]).toContain('CREATE TABLE [select]]]');
    expect(state.statementsCalls[0]?.statements[1]).toContain("VALUES (0, 2, 'O''Reilly')");
    expect(state.statementsCalls[0]?.statements[2]).toContain("VALUES (1, 3, 'plain')");
  });

  it('runs hooks, inserts, and repeated queries on one Oracle workflow', async () => {
    state.workflowResult = { headers: ['value', 'missing'], rows: [['ok', null]] };

    const result = await runCommand(
      csvsql,
      [
        '--db',
        'oracle://localhost/XEPDB1',
        '--insert',
        '--overwrite',
        '--tables',
        'events,untouched',
        '--db-schema',
        'Reporting',
        '--before-insert',
        'BEGIN|PREPARE',
        '--after-insert',
        'FINISH|END',
        '--sql-delimiter',
        '|',
        '--engine-option',
        'thick_mode',
        "{'lib_dir': '/opt/oracle'}",
        '--query',
        'SELECT 1|SELECT 2',
      ],
      { stdin: 'day,stamp\n2024-01-02,2024-01-02T03:04:05\n' },
    );

    expect(result).toEqual({ exitCode: 0, stdout: 'value,missing\nok,\n', stderr: '' });
    expect(state.workflowCalls).toHaveLength(1);
    const call = state.workflowCalls[0];
    expect(call).toMatchObject({
      connectionString: 'oracle://localhost/XEPDB1',
      engineOptions: { thickMode: { lib_dir: '/opt/oracle' } },
      queries: ['SELECT 1', 'SELECT 2'],
    });
    expect(call?.statements.slice(0, 3)).toEqual([
      'DROP TABLE IF EXISTS "Reporting".events;',
      'BEGIN',
      'PREPARE',
    ]);
    expect(call?.statements.join('\n')).toContain("DATE '2024-01-02'");
    expect(call?.statements.join('\n')).toContain("TIMESTAMP '2024-01-02 03:04:05'");
    expect(call?.statements.slice(-2)).toEqual(['FINISH', 'END']);
  });

  it('returns no output when external queries return no rows', async () => {
    const result = await runCommand(
      csvsql,
      ['--db', 'postgresql://localhost/example', '--query', 'UPDATE items SET value = 1'],
      { stdin: 'id\n2\n' },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('');
    expect(state.workflowCalls[0]?.queries).toEqual(['UPDATE items SET value = 1']);
  });
});

describe('csvsql fallback without node:sqlite', () => {
  const csv = [
    'amount,flag,stamp,note,optional',
    '10,true,2024-01-02T03:04:05,alpha,',
    '20,false,2024-01-03T04:05:06,beta',
    '',
  ].join('\n');

  it('formats inferred values for SELECT star', async () => {
    const result = await runCommand(csvsql, ['-y', '0', '--query', 'SELECT * FROM stdin'], {
      stdin: csv,
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout:
        'amount,flag,stamp,note,optional\n10.0,1,2024-01-02 03:04:05,alpha,\n20.0,0,2024-01-03 04:05:06,beta,\n',
      stderr: '',
    });
  });

  it.each([
    { query: 'SELECT count(*) FROM stdin WHERE flag = true', output: 'count_1\n1\n' },
    { query: 'SELECT count(*) AS total FROM stdin WHERE optional = null', output: 'total\n2\n' },
    { query: 'SELECT note FROM stdin WHERE amount = 20', output: 'note\nbeta\n' },
    { query: "SELECT note FROM stdin WHERE note = 'alpha'", output: 'note\nalpha\n' },
    { query: 'SELECT note FROM stdin WHERE flag = false', output: 'note\nbeta\n' },
    { query: 'SELECT note FROM stdin WHERE note = unquoted', output: 'note\n' },
    { query: 'SELECT note FROM stdin WHERE amount > 0', output: 'note\nalpha\nbeta\n' },
  ])('evaluates fallback predicate: $query', async ({ query, output }) => {
    const result = await runCommand(csvsql, ['-y', '0', '--query', query], { stdin: csv });

    expect(result).toEqual({ exitCode: 0, stdout: output, stderr: '' });
  });

  it('returns the final repeated literal SELECT with a BOM', async () => {
    const result = await runCommand(
      csvsql,
      ['--add-bom', '--query', 'SELECT 1 AS ignored', '--query', "SELECT 'hello' AS greeting"],
      { stdin: '' },
    );

    expect(result.stdout).toBe('\uFEFFgreeting\nhello\n');
  });

  it('uses an unaliased literal as its fallback header', async () => {
    const result = await runCommand(csvsql, ['--query', 'SELECT 1'], { stdin: '' });

    expect(result).toMatchObject({ exitCode: 0, stdout: '1\n1\n' });
    expect(result.stderr).toContain('RuntimeWarning: Error sniffing CSV dialect');
  });
});
