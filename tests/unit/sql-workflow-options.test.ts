import { describe, expect, it } from 'vitest';

import { parseSqlWorkflowOptions } from '@cli/sql-workflow-options';

describe('SQL workflow options', () => {
  it('parses query-file and named script results exactly', () => {
    expect(parseSqlWorkflowOptions(['--query-file=report.sql', 'input.csv'])).toMatchObject({
      argv: ['input.csv'],
      queryFile: 'report.sql',
    });
    expect(
      parseSqlWorkflowOptions([
        '--script',
        'report.sql',
        '--result',
        'details=details.csv',
        '--result=summary=-',
        '--execution-manifest',
        'run.json',
      ]),
    ).toMatchObject({
      argv: [],
      script: 'report.sql',
      results: [
        { name: 'details', path: 'details.csv' },
        { name: 'summary', path: '-' },
      ],
      executionManifest: 'run.json',
    });
  });

  it('enforces script result and manifest contracts', () => {
    expect(() => parseSqlWorkflowOptions(['--script', 'report.sql'])).toThrow('--result');
    expect(() =>
      parseSqlWorkflowOptions(['--script', 'report.sql', '--result', 'x=x.csv']),
    ).toThrow('--execution-manifest');
    expect(() =>
      parseSqlWorkflowOptions([
        '--script',
        'report.sql',
        '--result',
        'x=-',
        '--result',
        'y=-',
        '--execution-manifest',
        'run.json',
      ]),
    ).toThrow('at most one');
  });

  it('preserves workflow-looking values after the option separator', () => {
    expect(parseSqlWorkflowOptions(['--', '--script', 'literal.sql'])).toMatchObject({
      argv: ['--', '--script', 'literal.sql'],
      active: false,
    });
  });

  it.each([
    [['--query-file', 'a.sql', '--query-file=b.sql'], 'specified once'],
    [
      [
        '--script',
        'a.sql',
        '--script=b.sql',
        '--result',
        'x=x.csv',
        '--execution-manifest',
        'run.json',
      ],
      'specified once',
    ],
    [
      [
        '--script',
        'a.sql',
        '--result',
        'x=x.csv',
        '--execution-manifest',
        'a.json',
        '--execution-manifest=b.json',
      ],
      'specified once',
    ],
    [['--result', 'missing-equals'], 'NAME=PATH'],
    [['--result', '=missing-name'], 'NAME=PATH'],
    [
      [
        '--script',
        'a.sql',
        '--result',
        'x=a.csv',
        '--result',
        'x=b.csv',
        '--execution-manifest',
        'run.json',
      ],
      'names must be unique',
    ],
    [
      [
        '--script',
        'a.sql',
        '--query-file',
        'query.sql',
        '--result',
        'x=x.csv',
        '--execution-manifest',
        'run.json',
      ],
      'mutually exclusive',
    ],
    [['--execution-manifest', 'run.json'], 'require --script'],
    [['--script'], 'expected one argument'],
  ] as const)('rejects invalid SQL workflow argv %#', (argv, message) => {
    expect(() => parseSqlWorkflowOptions(argv)).toThrow(message);
  });
});
