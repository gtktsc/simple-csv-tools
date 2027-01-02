import { defineCliSnapshots } from './helpers.js';

const BEFORE = 'tests/fixtures/diff_before.csv';
const AFTER = 'tests/fixtures/diff_after.csv';

export const csvdiffSnapshotExamples = defineCliSnapshots('simple-csv-diff', [
  { title: 'compare rows by key', args: ['-c', 'id', BEFORE, AFTER] },
  { title: 'compare whole rows', args: [BEFORE, '-'], stdin: 'id,name,city,age\n1,Ann,Rome,20\n' },
  {
    title: 'report differences in the exit status',
    args: ['-c', 'id', '--exit-code', BEFORE, AFTER],
    expectedExitCode: 3,
  },
  { title: 'compare equal files', args: ['-c', 'id', '--exit-code', BEFORE, BEFORE] },
]);
