import { defineCliSnapshots } from './helpers.js';

const JOIN_A = 'tests/fixtures/join_a.csv';
const JOIN_B = 'tests/fixtures/join_b.csv';
const JOIN_C = 'tests/fixtures/join_c.csv';

export const csvjoinSnapshotExamples = defineCliSnapshots('simple-csv-join', [
  { title: 'join two files by id', args: ['-c', 'id', JOIN_A, JOIN_B] },
  { title: 'left join two files', args: ['-c', 'id', '--left', JOIN_A, JOIN_B] },
  { title: 'right join two files', args: ['-c', 'id', '--right', JOIN_A, JOIN_B] },
  { title: 'outer join two files', args: ['-c', 'id', '--outer', JOIN_A, JOIN_B] },
  { title: 'join files in reverse order', args: ['-c', 'id', JOIN_B, JOIN_A] },
  { title: 'join differently named keys', args: ['-c', 'id,code', JOIN_A, JOIN_C] },
  { title: 'join three files', args: ['-c', 'id,id,code', JOIN_A, JOIN_B, JOIN_C] },
  { title: 'left join three files', args: ['-c', 'id,id,code', '--left', JOIN_A, JOIN_B, JOIN_C] },
  {
    title: 'outer join three files',
    args: ['-c', 'id,id,code', '--outer', JOIN_A, JOIN_B, JOIN_C],
  },
  { title: 'join a file to itself', args: ['-c', 'id', JOIN_A, JOIN_A] },
  {
    title: 'join duplicate keys',
    args: ['-c', 'id', 'tests/fixtures/join_dup_a.csv', 'tests/fixtures/join_dup_b.csv'],
  },
  { title: 'combine files sequentially', args: [JOIN_A, JOIN_B] },
  { title: 'read one file unchanged', args: [JOIN_A] },
  { title: 'join without type inference', args: ['--no-inference', '-c', 'id', JOIN_A, JOIN_B] },
  { title: 'add byte order mark to join', args: ['--add-bom', '-c', 'id', JOIN_A, JOIN_B] },
]);
