import { PEOPLE_CSV, SALES_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvlookSnapshotExamples = defineCliSnapshots('simple-csv-look', [
  { title: 'render a readable table', args: ['--no-inference'], stdin: PEOPLE_CSV },
  { title: 'render an inferred table', args: [], stdin: PEOPLE_CSV },
  { title: 'limit displayed rows', args: ['--max-rows', '2'], stdin: SALES_CSV },
  { title: 'limit displayed columns', args: ['--max-columns', '2'], stdin: SALES_CSV },
  {
    title: 'limit rows and columns',
    args: ['--max-rows', '2', '--max-columns', '2'],
    stdin: SALES_CSV,
  },
  {
    title: 'truncate wide columns',
    args: ['--max-column-width', '8', '--no-inference'],
    stdin: 'name,description\nAda,analytical engine pioneer\nGrace,compiler pioneer\n',
  },
  {
    title: 'limit numeric precision',
    args: ['--max-precision', '2'],
    stdin: 'name,value\npi,3.1415926\ne,2.7182818\n',
  },
  {
    title: 'show full long numbers',
    args: ['--no-number-ellipsis'],
    stdin: 'name,value\nlarge,12345678901234567890\n',
  },
  {
    title: 'render semicolon separated input',
    args: ['--delimiter', ';', '--no-inference'],
    stdin: 'name;score\nAda;10\nGrace;12\n',
  },
  {
    title: 'render tab separated input',
    args: ['--tabs', '--no-inference'],
    stdin: 'name\tscore\nAda\t10\nGrace\t12\n',
  },
  {
    title: 'render rows without a header',
    args: ['--no-header-row', '--no-inference'],
    stdin: 'Ada,10\nGrace,12\n',
  },
  {
    title: 'skip metadata before rendering',
    args: ['--skip-lines', '1', '--no-inference'],
    stdin: 'generated report\nname,score\nAda,10\n',
  },
  { title: 'render blank values', args: ['--blanks'], stdin: 'name,note\nAda,\nGrace,none\n' },
  {
    title: 'render custom null values',
    args: ['--null-value', 'NA'],
    stdin: 'name,score\nAda,NA\nGrace,12\n',
  },
  {
    title: 'render unicode values',
    args: ['--no-inference'],
    stdin: 'city,country\nŁódź,Polska\n東京,日本\nZürich,Schweiz\n',
  },
]);
