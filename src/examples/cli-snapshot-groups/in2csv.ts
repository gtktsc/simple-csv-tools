import { defineCliSnapshots } from './helpers.js';

export const in2csvSnapshotExamples = defineCliSnapshots('simple-csv-in2csv', [
  {
    title: 'convert JSON records to CSV',
    args: ['--format', 'json'],
    stdin: '[{"name":"Ada","score":10},{"name":"Grace","score":12}]',
  },
  {
    title: 'convert JSON records without inference',
    args: ['--format', 'json', '--no-inference'],
    stdin: '[{"name":"Ada","score":10},{"name":"Grace","score":12}]',
  },
  {
    title: 'flatten nested JSON records',
    args: ['--format', 'json', '--no-inference', 'tests/fixtures/nested_records.json'],
  },
  {
    title: 'select a keyed JSON array',
    args: [
      '--format',
      'json',
      '--key',
      'rows',
      '--no-inference',
      'tests/fixtures/records_keyed.json',
    ],
  },
  {
    title: 'convert JSON array rows',
    args: ['--format', 'json', '--no-inference', 'tests/fixtures/array_rows.json'],
  },
  {
    title: 'convert sparse JSON records',
    args: ['--format', 'json', '--no-inference'],
    stdin: '[{"a":1},{"b":2},{"a":3,"b":4}]',
  },
  {
    title: 'convert scalar JSON records',
    args: ['--format', 'json', '--no-inference', 'tests/fixtures/scalar_records.json'],
  },
  {
    title: 'convert newline delimited JSON',
    args: ['--format', 'ndjson', '--no-inference', 'tests/fixtures/records.ndjson'],
  },
  {
    title: 'convert nested newline delimited JSON',
    args: ['--format', 'ndjson', '--no-inference', 'tests/fixtures/nested_records.ndjson'],
  },
  {
    title: 'convert GeoJSON features',
    args: ['--format', 'geojson', 'tests/fixtures/points.geojson'],
  },
  {
    title: 'normalize CSV without inference',
    args: ['--format', 'csv', '--no-inference', '--snifflimit', '0'],
    stdin: 'name,score\nAda,10\nGrace,12\n',
  },
  {
    title: 'convert fixed width text',
    args: [
      '--format',
      'fixed',
      '--schema',
      'tests/fixtures/fixed_schema.csv',
      'tests/fixtures/fixed_width.txt',
    ],
  },
  {
    title: 'convert a DBF table',
    args: ['--format', 'dbf', '--no-inference', 'tests/fixtures/simple.dbf'],
  },
  {
    title: 'convert an XLSX sheet',
    args: ['--format', 'xlsx', '--no-inference', 'tests/fixtures/simple.xlsx'],
  },
  {
    title: 'list XLSX sheet names',
    args: ['--format', 'xlsx', '--names', 'tests/fixtures/simple.xlsx'],
  },
]);
