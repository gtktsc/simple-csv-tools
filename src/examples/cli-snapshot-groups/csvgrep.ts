import { PEOPLE_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvgrepSnapshotExamples = defineCliSnapshots('simple-csv-grep', [
  { title: 'filter an exact value', args: ['-c', 'status', '-r', '^active$'], stdin: PEOPLE_CSV },
  { title: 'match an exact name', args: ['-c', 'name', '-m', 'Ada'], stdin: PEOPLE_CSV },
  {
    title: 'match names by prefix',
    args: ['-c', 'name', '-r', '^(Ada|Grace)$'],
    stdin: PEOPLE_CSV,
  },
  { title: 'match numeric text', args: ['-c', 'score', '-r', '^(10|12)$'], stdin: PEOPLE_CSV },
  {
    title: 'invert status matches',
    args: ['-c', 'status', '-m', 'active', '--invert-match'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'match any selected column',
    args: ['-c', 'name,status', '-r', '^(Ada|inactive)$', '--any-match'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'require every selected column to match',
    args: ['-c', 'name,status', '-r', 'a'],
    stdin: PEOPLE_CSV,
  },
  { title: 'list searchable column names', args: ['--names'], stdin: PEOPLE_CSV },
  {
    title: 'use zero based column numbering',
    args: ['--zero', '-c', '1', '-m', 'active'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'filter semicolon input',
    args: ['-d', ';', '-c', 'status', '-m', 'active'],
    stdin: 'name;status\nAda;active\nGrace;inactive\n',
  },
  {
    title: 'filter tab separated input',
    args: ['--tabs', '-c', '2', '-m', 'active'],
    stdin: 'name\tstatus\nAda\tactive\nGrace\tinactive\n',
  },
  {
    title: 'filter rows without a header',
    args: ['--no-header-row', '-c', '2', '-m', 'active'],
    stdin: 'Ada,active\nGrace,inactive\n',
  },
  {
    title: 'skip metadata before filtering',
    args: ['--skip-lines', '1', '-c', 'status', '-m', 'active'],
    stdin: 'generated report\nname,status\nAda,active\nGrace,inactive\n',
  },
  {
    title: 'match unicode names',
    args: ['-c', 'name', '-r', '^(Łukasz|Zoë)$'],
    stdin: 'name,status\nŁukasz,active\nZoë,inactive\n李,active\n',
  },
  {
    title: 'include source line numbers',
    args: ['--linenumbers', '-c', 'status', '-m', 'active'],
    stdin: PEOPLE_CSV,
  },
]);
