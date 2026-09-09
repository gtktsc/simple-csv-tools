import { defineCliSnapshots } from './helpers.js';

const query = (title: string, sql: string, extraArgs: readonly string[] = []) => ({
  title,
  args: [...extraArgs, '--query', sql],
});

export const sql2csvSnapshotExamples = defineCliSnapshots('simple-csv-sql2csv', [
  query('export a SQLite query', 'select 1 as value union all select 2 as value'),
  query('export text values', "select 'Ada' as name union all select 'Grace' as name"),
  query('export multiple columns', "select 1 as id, 'Ada' as name union all select 2, 'Grace'"),
  query('export null values', "select 1 as id, null as note union all select 2, 'ready'"),
  query('export boolean expressions', 'select 1 < 2 as enabled, 2 < 1 as disabled'),
  query('export decimal values', 'select 3.14159 as pi, 2.71828 as e'),
  query('export quoted CSV text', "select 'a,b' as comma, 'a\"b' as quote"),
  query('export multiline text', "select 'first' || char(10) || 'second' as note"),
  query(
    'export generated rows',
    'with recursive n(value) as (select 1 union all select value + 1 from n where value < 5) select value from n',
  ),
  query('export calculated values', 'select 6 * 7 as product, round(10.0 / 3, 2) as ratio'),
  query(
    'export sorted values',
    'select 3 as value union all select 1 union all select 2 order by value',
  ),
  query('export without a header row', 'select 1 as value union all select 2', ['--no-header-row']),
  query('export with line numbers', "select 'Ada' as name union all select 'Grace'", [
    '--linenumbers',
  ]),
  query(
    'export headerless rows with line numbers',
    "select 'Ada' as name union all select 'Grace'",
    ['--no-header-row', '--linenumbers'],
  ),
  query(
    'export unicode values',
    "select 'Łódź' as city union all select '東京' union all select 'Zürich'",
  ),
]);
