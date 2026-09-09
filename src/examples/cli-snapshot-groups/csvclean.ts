import { defineCliSnapshots } from './helpers.js';

export const csvcleanSnapshotExamples = defineCliSnapshots('simple-csv-clean', [
  {
    title: 'fill a short row',
    args: ['--length-mismatch', '--fill-short-rows', '--fillvalue', 'missing'],
    stdin: 'name,score\nAda\nGrace,12\n',
  },
  {
    title: 'fill short rows with empty values',
    args: ['--fill-short-rows'],
    stdin: 'a,b,c\n1,2\n3,4,5\n',
  },
  {
    title: 'fill several missing cells',
    args: ['--fill-short-rows', '--fillvalue', 'NA'],
    stdin: 'a,b,c,d\n1\n2,3\n4,5,6\n',
  },
  {
    title: 'normalize spaces in headers',
    args: ['--header-normalize-space'],
    stdin: ' first   name , last name \nAda,Lovelace\n',
  },
  {
    title: 'normalize tabs in headers',
    args: ['--header-normalize-space'],
    stdin: 'first\t name,last\tname\nAda,Lovelace\n',
  },
  {
    title: 'join a split row',
    args: ['--join-short-rows', '--separator', ' / '],
    stdin: 'name,note\nAda,first\ncontinued\nGrace,done\n',
  },
  { title: 'check valid row lengths', args: ['--length-mismatch'], stdin: 'a,b\n1,2\n3,4\n' },
  { title: 'check populated columns', args: ['--empty-columns'], stdin: 'a,b\n1,2\n3,4\n' },
  {
    title: 'run every check on clean data',
    args: ['--enable-all-checks'],
    stdin: 'a,b\n1,2\n3,4\n',
  },
  {
    title: 'check semicolon input',
    args: ['--length-mismatch', '-d', ';'],
    stdin: 'a;b\n1;2\n3;4\n',
  },
  {
    title: 'check tab separated input',
    args: ['--length-mismatch', '--tabs'],
    stdin: 'a\tb\n1\t2\n3\t4\n',
  },
  {
    title: 'skip metadata before checking',
    args: ['--length-mismatch', '--skip-lines', '1'],
    stdin: 'generated report\na,b\n1,2\n',
  },
  {
    title: 'include line numbers',
    args: ['--length-mismatch', '--linenumbers'],
    stdin: 'a,b\n1,2\n3,4\n',
  },
  {
    title: 'add an output byte order mark',
    args: ['--length-mismatch', '--add-bom'],
    stdin: 'a,b\n1,2\n',
  },
  {
    title: 'normalize headers and fill rows',
    args: ['--header-normalize-space', '--fill-short-rows', '--fillvalue', 'unknown'],
    stdin: ' first name , score \nAda\nGrace,12\n',
  },
]);
