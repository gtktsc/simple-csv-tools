import { defineCliSnapshots } from './helpers.js';

const DUMMY = 'tests/fixtures/dummy.csv';
const evaluateAtEof = (expression: string): string => `${expression}\n`;

export const csvjsSnapshotExamples = defineCliSnapshots('simple-csv-js', [
  {
    title: 'inspect a dictionary row',
    args: ['--dict', DUMMY],
    stdin: evaluateAtEof('reader.next().value'),
  },
  { title: 'list dictionary rows', args: ['--dict', DUMMY], stdin: evaluateAtEof('[...reader]') },
  {
    title: 'read dictionary keys',
    args: ['--dict', DUMMY],
    stdin: evaluateAtEof('Object.keys(reader.next().value)'),
  },
  {
    title: 'sum dictionary values',
    args: ['--dict', DUMMY],
    stdin: evaluateAtEof(
      'Object.values(reader.next().value).map(Number).reduce((sum, value) => sum + value, 0)',
    ),
  },
  { title: 'inspect raw rows', args: [DUMMY], stdin: evaluateAtEof('[...reader]') },
  { title: 'inspect reader line number', args: [DUMMY], stdin: evaluateAtEof('reader.lineNumber') },
  { title: 'advance reader once', args: [DUMMY], stdin: evaluateAtEof('reader.next()') },
  {
    title: 'advance reader twice',
    args: [DUMMY],
    stdin: evaluateAtEof('reader.next(); reader.next()'),
  },
  {
    title: 'inspect rows without a header',
    args: ['--no-header-row', DUMMY],
    stdin: evaluateAtEof('[...reader]'),
  },
  {
    title: 'inspect inferred table columns',
    args: ['--typed', DUMMY],
    stdin: evaluateAtEof('table.columnNames'),
  },
  {
    title: 'inspect inferred table types',
    args: ['--typed', DUMMY],
    stdin: evaluateAtEof('table.columnTypes'),
  },
  {
    title: 'inspect native table rows',
    args: ['--typed', DUMMY],
    stdin: evaluateAtEof('table.rows'),
  },
  {
    title: 'inspect first native table row',
    args: ['--typed', DUMMY],
    stdin: evaluateAtEof('table.rows[0]'),
  },
  {
    title: 'disable native table inference',
    args: ['--typed', '--no-inference', DUMMY],
    stdin: evaluateAtEof('table.columnTypes'),
  },
  {
    title: 'inspect ragged dictionary data',
    args: ['--dict', 'tests/fixtures/ragged.csv'],
    stdin: evaluateAtEof('reader.next().value'),
  },
  { title: 'explicit repl dot exit', args: [DUMMY], stdin: '.exit\n' },
  { title: 'explicit exit function', args: [DUMMY], stdin: 'reader.lineNumber\nexit()\n' },
  { title: 'explicit quit function', args: [DUMMY], stdin: 'reader.lineNumber\nquit()\n' },
]);
