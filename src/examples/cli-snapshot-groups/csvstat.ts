import { PEOPLE_CSV, SALES_CSV, VALUES_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvstatSnapshotExamples = defineCliSnapshots('simple-csv-stat', [
  { title: 'count data rows', args: ['--count', '--snifflimit', '0'], stdin: PEOPLE_CSV },
  {
    title: 'report inferred column types',
    args: ['--type', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'calculate numeric mean',
    args: ['--columns', 'score', '--mean', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'calculate numeric sum',
    args: ['--columns', 'amount', '--sum', '--snifflimit', '0'],
    stdin: SALES_CSV,
  },
  {
    title: 'calculate numeric median',
    args: ['--columns', 'score', '--median', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  { title: 'find minimum values', args: ['--min', '--snifflimit', '0'], stdin: PEOPLE_CSV },
  { title: 'find maximum values', args: ['--max', '--snifflimit', '0'], stdin: PEOPLE_CSV },
  { title: 'count unique values', args: ['--unique', '--snifflimit', '0'], stdin: PEOPLE_CSV },
  { title: 'count null values', args: ['--nulls', '--snifflimit', '0'], stdin: VALUES_CSV },
  { title: 'count nonnull values', args: ['--non-nulls', '--snifflimit', '0'], stdin: VALUES_CSV },
  {
    title: 'calculate standard deviation',
    args: ['--columns', 'score', '--stdev', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'measure text lengths',
    args: ['--columns', 'name', '--len', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'report frequent values',
    args: ['--columns', 'status', '--freq', '--freq-count', '3', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'write statistics as JSON',
    args: ['--json', '--indent', '2', '--snifflimit', '0'],
    stdin: PEOPLE_CSV,
  },
  { title: 'write statistics as CSV', args: ['--csv', '--snifflimit', '0'], stdin: PEOPLE_CSV },
]);
