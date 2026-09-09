import { PEOPLE_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvformatSnapshotExamples = defineCliSnapshots('simple-csv-format', [
  { title: 'normalize default CSV output', args: [], stdin: PEOPLE_CSV },
  { title: 'write semicolon delimited output', args: ['--out-delimiter', ';'], stdin: PEOPLE_CSV },
  { title: 'write pipe delimited output', args: ['--out-delimiter', '|'], stdin: PEOPLE_CSV },
  { title: 'write tab delimited output', args: ['--out-tabs'], stdin: PEOPLE_CSV },
  { title: 'write ascii separated output', args: ['--out-asv'], stdin: PEOPLE_CSV },
  { title: 'skip the header row', args: ['--skip-header'], stdin: PEOPLE_CSV },
  { title: 'quote every field', args: ['--out-quoting', '1'], stdin: PEOPLE_CSV },
  { title: 'quote nonnumeric fields', args: ['--out-quoting', '2'], stdin: PEOPLE_CSV },
  {
    title: 'quote no fields',
    args: ['--out-quoting', '3', '--out-escapechar', '\\'],
    stdin: 'name,note\nAda,plain\nGrace,done\n',
  },
  {
    title: 'use single quote characters',
    args: ['--out-quotechar', "'", '--out-quoting', '1'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'write windows line endings',
    args: ['--out-lineterminator', '\r\n'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'convert semicolon input',
    args: ['--delimiter', ';'],
    stdin: 'name;score\nAda;10\nGrace;12\n',
  },
  {
    title: 'convert tab separated input',
    args: ['--tabs'],
    stdin: 'name\tscore\nAda\t10\nGrace\t12\n',
  },
  { title: 'format rows without a header', args: ['--no-header-row'], stdin: 'Ada,10\nGrace,12\n' },
  { title: 'add an output byte order mark', args: ['--add-bom'], stdin: PEOPLE_CSV },
]);
