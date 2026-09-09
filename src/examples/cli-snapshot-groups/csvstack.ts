import { defineCliSnapshots } from './helpers.js';

const DUMMY = 'tests/fixtures/dummy.csv';
const DATES = 'tests/fixtures/dates.csv';

export const csvstackSnapshotExamples = defineCliSnapshots('simple-csv-stack', [
  { title: 'stack two matching files', args: [DUMMY, DUMMY] },
  { title: 'stack three matching files', args: [DUMMY, DUMMY, DUMMY] },
  { title: 'stack files with group labels', args: ['--groups', 'first,second', DUMMY, DUMMY] },
  {
    title: 'name the group column',
    args: ['--groups', 'first,second', '--group-name', 'source', DUMMY, DUMMY],
  },
  { title: 'label rows by filename', args: ['--filenames', DUMMY, DATES] },
  {
    title: 'name the filename column',
    args: ['--filenames', '--group-name', 'file', DUMMY, DATES],
  },
  {
    title: 'stack files with different columns',
    args: ['tests/fixtures/join_a.csv', 'tests/fixtures/join_b.csv'],
  },
  {
    title: 'stack three different schemas',
    args: ['tests/fixtures/join_a.csv', 'tests/fixtures/join_b.csv', 'tests/fixtures/join_c.csv'],
  },
  { title: 'stack one file', args: [DUMMY] },
  {
    title: 'stack semicolon separated files',
    args: ['--delimiter', ';', 'tests/fixtures/semicolon.csv', 'tests/fixtures/semicolon.csv'],
  },
  {
    title: 'stack tab separated files',
    args: ['--tabs', 'tests/fixtures/dummy.tsv', 'tests/fixtures/dummy.tsv'],
  },
  {
    title: 'stack rows without headers',
    args: [
      '--no-header-row',
      'tests/fixtures/no_header_two_col.csv',
      'tests/fixtures/no_header_two_col.csv',
    ],
  },
  { title: 'stack with unicode group labels', args: ['--groups', 'północ,東京', DUMMY, DUMMY] },
  { title: 'include source line numbers', args: ['--linenumbers', DUMMY, DUMMY] },
  { title: 'add an output byte order mark', args: ['--add-bom', DUMMY, DUMMY] },
  {
    title: 'apply exact text and decimal schema',
    args: ['--schema', 'tests/fixtures/manifest-lines.schema.json'],
    stdin: 'id,amount\n01,1.2\n',
  },
  {
    title: 'skip invalid schema records with exit three',
    args: ['--schema', 'tests/fixtures/manifest-lines.schema.json', '--on-invalid', 'skip'],
    stdin: 'id,amount\n01,bad\n02,2.00\n',
    expectedExitCode: 3,
  },
  {
    title: 'allow invalid schema records explicitly',
    args: [
      '--schema',
      'tests/fixtures/manifest-lines.schema.json',
      '--on-invalid',
      'skip',
      '--allow-invalid',
    ],
    stdin: 'id,amount\n01,bad\n02,2.00\n',
  },
  {
    title: 'reject unknown strict schema column',
    args: ['--schema', 'tests/fixtures/manifest-lines.schema.json', '--strict-schema'],
    stdin: 'id,extra\n01,x\n',
    expectedExitCode: 1,
  },
  {
    title: 'stack manifest sources with typed metadata',
    args: [
      '--inputs',
      'tests/fixtures/manifest-sources.csv',
      '--path-column',
      'line_file',
      '--metadata',
      'source_key,month,one_off',
      '--schema',
      'tests/fixtures/manifest-lines.schema.json',
    ],
  },
]);
