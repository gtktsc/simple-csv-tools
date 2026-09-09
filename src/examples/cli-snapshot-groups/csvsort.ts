import { VALUES_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvsortSnapshotExamples = defineCliSnapshots('simple-csv-sort', [
  { title: 'sort numeric values ascending', args: ['-c', 'value', '-y', '0'], stdin: VALUES_CSV },
  {
    title: 'sort numeric values descending',
    args: ['-c', 'value', '--reverse', '-y', '0'],
    stdin: VALUES_CSV,
  },
  {
    title: 'sort names case sensitively',
    args: ['-c', 'name', '--no-inference'],
    stdin: VALUES_CSV,
  },
  {
    title: 'sort names ignoring case',
    args: ['-c', 'name', '--ignore-case', '--no-inference'],
    stdin: VALUES_CSV,
  },
  {
    title: 'sort by two columns',
    args: ['-c', 'status,score', '-y', '0'],
    stdin: 'name,status,score\nAda,active,10\nLinus,active,8\nGrace,inactive,12\n',
  },
  { title: 'sort by column index', args: ['-c', '2', '-y', '0'], stdin: VALUES_CSV },
  {
    title: 'sort using zero based index',
    args: ['--zero', '-c', '1', '-y', '0'],
    stdin: VALUES_CSV,
  },
  { title: 'list sortable column names', args: ['--names'], stdin: VALUES_CSV },
  { title: 'list zero based column names', args: ['--names', '--zero'], stdin: VALUES_CSV },
  {
    title: 'sort semicolon input',
    args: ['--delimiter', ';', '-c', 'score', '-y', '0'],
    stdin: 'name;score\nAda;10\nGrace;12\nLinus;8\n',
  },
  {
    title: 'sort tab separated input',
    args: ['--tabs', '-c', '2', '-y', '0'],
    stdin: 'name\tscore\nAda\t10\nGrace\t12\nLinus\t8\n',
  },
  {
    title: 'sort rows without a header',
    args: ['--no-header-row', '-c', '2', '-y', '0'],
    stdin: 'Ada,10\nGrace,12\nLinus,8\n',
  },
  {
    title: 'sort dates',
    args: ['-c', 'date', '-y', '0'],
    stdin: 'name,date\nnew,2026-07-22\nold,2020-01-01\nmid,2024-05-10\n',
  },
  {
    title: 'sort leading zero text',
    args: ['-c', 'code', '--no-leading-zeroes', '-y', '0'],
    stdin: 'code,name\n010,Grace\n002,Ada\n100,Linus\n',
  },
  {
    title: 'add an output byte order mark',
    args: ['--add-bom', '-c', 'value', '-y', '0'],
    stdin: VALUES_CSV,
  },
]);
