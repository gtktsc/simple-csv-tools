import { PEOPLE_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvcutSnapshotExamples = defineCliSnapshots('simple-csv-cut', [
  { title: 'select named columns', args: ['-c', 'name,score'], stdin: PEOPLE_CSV },
  { title: 'select first column by index', args: ['-c', '1'], stdin: PEOPLE_CSV },
  { title: 'select first and third columns', args: ['-c', '1,3'], stdin: PEOPLE_CSV },
  { title: 'select a column range', args: ['-c', '1-2'], stdin: PEOPLE_CSV },
  { title: 'exclude status column', args: ['-C', 'status'], stdin: PEOPLE_CSV },
  { title: 'exclude first column', args: ['-C', '1'], stdin: PEOPLE_CSV },
  { title: 'list column names', args: ['--names'], stdin: PEOPLE_CSV },
  { title: 'list zero based column names', args: ['--names', '--zero'], stdin: PEOPLE_CSV },
  {
    title: 'delete empty rows',
    args: ['-c', 'name,score', '--delete-empty-rows'],
    stdin: 'name,status,score\nAda,active,10\n,,\nGrace,inactive,12\n',
  },
  {
    title: 'cut semicolon input',
    args: ['-d', ';', '-c', 'name,score'],
    stdin: 'name;status;score\nAda;active;10\nGrace;inactive;12\n',
  },
  {
    title: 'cut tab separated input',
    args: ['--tabs', '-c', 'name,score'],
    stdin: 'name\tstatus\tscore\nAda\tactive\t10\n',
  },
  {
    title: 'cut rows without a header',
    args: ['--no-header-row', '-c', '2'],
    stdin: 'Ada,active,10\nGrace,inactive,12\n',
  },
  {
    title: 'skip metadata before cutting',
    args: ['--skip-lines', '1', '-c', 'name'],
    stdin: 'generated report\nname,score\nAda,10\n',
  },
  {
    title: 'include source line numbers',
    args: ['--linenumbers', '-c', 'name,score'],
    stdin: PEOPLE_CSV,
  },
  { title: 'add an output byte order mark', args: ['--add-bom', '-c', 'name'], stdin: PEOPLE_CSV },
]);
