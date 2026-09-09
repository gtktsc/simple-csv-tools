import { PEOPLE_CSV } from './fixtures.js';
import { defineCliSnapshots } from './helpers.js';

export const csvjsonSnapshotExamples = defineCliSnapshots('simple-csv-json', [
  { title: 'convert CSV to inferred JSON', args: [], stdin: PEOPLE_CSV },
  { title: 'convert CSV without inference', args: ['--no-inference'], stdin: PEOPLE_CSV },
  { title: 'indent JSON by two spaces', args: ['--indent', '2'], stdin: PEOPLE_CSV },
  {
    title: 'indent JSON by four spaces',
    args: ['--indent', '4', '--no-inference'],
    stdin: PEOPLE_CSV,
  },
  { title: 'key JSON records by name', args: ['--key', 'name'], stdin: PEOPLE_CSV },
  {
    title: 'stream newline delimited JSON',
    args: ['--stream', '--no-inference'],
    stdin: PEOPLE_CSV,
  },
  {
    title: 'convert semicolon separated CSV',
    args: ['--delimiter', ';', '--no-inference'],
    stdin: 'name;score\nAda;10\nGrace;12\n',
  },
  {
    title: 'convert tab separated values',
    args: ['--tabs', '--no-inference'],
    stdin: 'name\tscore\nAda\t10\nGrace\t12\n',
  },
  {
    title: 'convert rows without a header',
    args: ['--no-header-row', '--no-inference'],
    stdin: 'Ada,10\nGrace,12\n',
  },
  {
    title: 'skip metadata before conversion',
    args: ['--skip-lines', '1', '--no-inference'],
    stdin: 'generated report\nname,score\nAda,10\n',
  },
  {
    title: 'preserve leading zero strings',
    args: ['--no-leading-zeroes'],
    stdin: 'code,name\n001,Ada\n010,Grace\n',
  },
  { title: 'preserve blank strings', args: ['--blanks'], stdin: 'name,note\nAda,\nGrace,none\n' },
  {
    title: 'convert custom null values',
    args: ['--null-value', 'NA'],
    stdin: 'name,score\nAda,NA\nGrace,12\n',
  },
  {
    title: 'create GeoJSON points',
    args: ['--lat', 'lat', '--lon', 'lon'],
    stdin: 'name,lat,lon\nWarsaw,52.23,21.01\nParis,48.85,2.35\n',
  },
  {
    title: 'create GeoJSON without bounding box',
    args: ['--lat', 'lat', '--lon', 'lon', '--no-bbox'],
    stdin: 'name,lat,lon\nWarsaw,52.23,21.01\nParis,48.85,2.35\n',
  },
]);
