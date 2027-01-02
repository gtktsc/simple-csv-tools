import { PEOPLE_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

const VISITS_CSV = 'email,page\nada@example.com,home\nbob@example.com,home\nada@example.com,docs\n';

export const csvdedupeSnapshotExamples = defineCliSnapshots('simple-csv-dedupe', [
  { title: 'keep rows without repeats', args: [], stdin: PEOPLE_CSV },
  {
    title: 'remove repeated rows',
    args: [],
    stdin: 'id,name\n1,Ada\n2,Grace\n1,Ada\n',
  },
  { title: 'keep the first row per key', args: ['-c', 'email'], stdin: VISITS_CSV },
  {
    title: 'keep the last row per key',
    args: ['-c', 'email', '--keep', 'last'],
    stdin: VISITS_CSV,
  },
  {
    title: 'use two key columns',
    args: ['-c', 'email,page'],
    stdin: `${VISITS_CSV}bob@example.com,home\n`,
  },
  {
    title: 'use input without a header',
    args: ['--no-header-row', '-c', '1'],
    stdin: 'Ada,10\nAda,11\nGrace,12\n',
  },
]);
