import { PEOPLE_CSV, SALES_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

const query = (title: string, sql: string, stdin = PEOPLE_CSV) => ({
  title,
  args: ['--snifflimit', '0', '--query', sql],
  stdin,
});

export const csvsqlSnapshotExamples = defineCliSnapshots('simple-csv-sql', [
  query('select every column', 'select * from stdin'),
  query('select named columns', 'select name, score from stdin'),
  query('filter rows with SQL', 'select name, score from stdin where score >= 10 order by name'),
  query('sort rows ascending with SQL', 'select * from stdin order by score, name'),
  query('sort rows descending with SQL', 'select * from stdin order by score desc, name'),
  query('count all rows with SQL', 'select count(*) as total from stdin'),
  query('calculate average with SQL', 'select round(avg(score), 2) as average_score from stdin'),
  query(
    'group rows with SQL',
    'select status, count(*) as total from stdin group by status order by status',
  ),
  query('limit SQL results', 'select name from stdin order by name limit 2'),
  query('alias SQL columns', 'select name as person, score as points from stdin order by person'),
  query('calculate SQL expressions', 'select name, score * 2 as doubled from stdin order by name'),
  query(
    'classify rows with SQL',
    "select name, case when score >= 10 then 'high' else 'low' end as band from stdin order by name",
  ),
  query('select distinct SQL values', 'select distinct status from stdin order by status'),
  query(
    'filter an SQL range',
    'select name, score from stdin where score between 9 and 12 order by score',
  ),
  query(
    'summarize sales with SQL',
    "select region, printf('%.2f', sum(amount)) as total from stdin group by region order by region",
    SALES_CSV,
  ),
  {
    title: 'sum exact schema decimal in SQLite',
    args: [
      '--schema',
      'tests/fixtures/manifest-lines.schema.json',
      '--snifflimit',
      '0',
      '--query',
      'select DECIMAL_SUM(amount) as total from stdin',
    ],
    stdin: 'id,amount\n01,16253093.77\n02,0.01\n',
  },
  {
    title: 'skip invalid SQL import with exit three',
    args: [
      '--schema',
      'tests/fixtures/manifest-lines.schema.json',
      '--on-invalid',
      'skip',
      '--snifflimit',
      '0',
      '--query',
      'select count(*) as total from stdin',
    ],
    stdin: 'id,amount\n01,bad\n02,2.00\n',
    expectedExitCode: 3,
  },
  {
    title: 'execute an explicit query file',
    args: ['--snifflimit', '0', '--query-file', 'tests/fixtures/people-query.sql'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'query manifest sources in one lines table',
    args: [
      '--inputs',
      'tests/fixtures/manifest-sources.csv',
      '--path-column',
      'line_file',
      '--metadata',
      'source_key,month,one_off',
      '--schema',
      'tests/fixtures/manifest-lines.schema.json',
      '--snifflimit',
      '0',
      '--query',
      'select source_key, id, amount from lines order by rowid',
    ],
  },
  {
    title: 'keep stdout with explicit output dash',
    args: ['--output', '-', '--snifflimit', '0', '--query', 'select count(*) as total from stdin'],
    stdin: PEOPLE_CSV,
  },
]);
