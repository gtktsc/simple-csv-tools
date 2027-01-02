import type { CliSnapshotExample } from '@csv-types/examples';

import { defineCliSnapshots } from './helpers.js';

const CODES_CSV = 'id,code,qty,price\n007,NA,1,"1,000"\n012,PL,2,2.5\n';

/** Snapshots for column typing and the other options that csvkit does not have. */
export const columnTypeSnapshotExamples: readonly CliSnapshotExample[] = [
  ...defineCliSnapshots('simple-csv-json', [
    { title: 'keep code columns as text', args: ['--text-columns', 'id,code'], stdin: CODES_CSV },
    {
      title: 'write whole numbers as integers',
      args: ['--integers', '--text-columns', 'id,code'],
      stdin: CODES_CSV,
    },
  ]),
  ...defineCliSnapshots('simple-csv-look', [
    { title: 'keep code columns as text', args: ['--text-columns', 'id,code'], stdin: CODES_CSV },
  ]),
  ...defineCliSnapshots('simple-csv-sort', [
    {
      title: 'sort one column descending',
      args: ['-c', 'team,score', '--descending', 'score'],
      stdin: 'team,score\nb,1\na,2\na,10\na,\n',
    },
  ]),
  ...defineCliSnapshots('simple-csv-sql', [
    {
      title: 'create integer and text columns',
      args: ['--integers', '--text-columns', 'id,code', '--tables', 'codes'],
      stdin: CODES_CSV,
    },
    {
      title: 'query integer and text columns',
      args: [
        '--integers',
        '--text-columns',
        'id,code',
        '--query',
        'SELECT id, code, qty / 2 AS half, typeof(price) AS kind FROM stdin',
      ],
      stdin: CODES_CSV,
    },
  ]),
  ...defineCliSnapshots('simple-csv-cut', [
    {
      title: 'rename columns and take a page of rows',
      args: ['-c', 'id,qty', '--rename', 'qty=quantity', '--offset', '1', '--limit', '1'],
      stdin: `${CODES_CSV}013,DE,3,4\n`,
    },
  ]),
  ...defineCliSnapshots('simple-csv-grep', [
    {
      title: 'match text in any letter case',
      args: ['-c', 'code', '-m', 'pl', '--ignore-case'],
      stdin: CODES_CSV,
    },
  ]),
  ...defineCliSnapshots('simple-csv-format', [
    { title: 'transpose a table', args: ['--transpose'], stdin: CODES_CSV },
    {
      title: 'escape spreadsheet formulas',
      args: ['--escape-formulas'],
      stdin: 'name,total\n=HYPERLINK("x"),-5\n@sum,+1 000\n',
    },
  ]),
  ...defineCliSnapshots('simple-csv-in2csv', [
    {
      title: 'convert an OpenDocument sheet',
      args: ['--sheet', 'Orders', 'tests/fixtures/spreadsheet.ods'],
    },
    { title: 'list OpenDocument sheet names', args: ['-n', 'tests/fixtures/spreadsheet.ods'] },
  ]),
];
