import assert from 'node:assert/strict';
import { access, copyFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { execa } from 'execa';

const librarySmoke = `
import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createRequire } from 'node:module';
import {
  parseCsv, parseCsvStream, stringifyCsvStream, selectColumns, filterRows,
  sortRows, joinCsvTables, stackCsvTables, summarizeCsv, CsvRangeError,
} from 'simple-csv-tools';
import { geoJsonToCsv, guessFormat } from 'simple-csv-tools/convert';
import { querySqlite, querySql, CsvSqlError } from 'simple-csv-tools/sql';
import metadata from 'simple-csv-tools/package.json' with { type: 'json' };

assert.equal(metadata.name, 'simple-csv-tools');
assert.equal(guessFormat('records.json'), 'json');
assert.equal(geoJsonToCsv({type: 'FeatureCollection', features: [
  {type: 'Feature', properties: {name: 'Ada'}, geometry: null},
]}), 'id,name,geojson,type,longitude,latitude\\n,Ada,null,,,\\n');
const table = {headers: ['id', 'name'], rows: [['001', 'Ada'], ['002', 'Grace']]};
assert.deepEqual(selectColumns(table, ['id']).rows, [['001'], ['002']]);
assert.deepEqual(filterRows(table, row => row[0] === '002').rows, [['002', 'Grace']]);
assert.deepEqual(sortRows(table, {column: 'name', direction: 'descending'}).rows[0], ['002', 'Grace']);
assert.deepEqual(joinCsvTables(table, {
  headers: ['id', 'status'], rows: [['001', 'active'], ['002', 'inactive']],
}, {leftKey: 'id', rightKey: 'id'}).rows, [['001', 'Ada', 'active'], ['002', 'Grace', 'inactive']]);
assert.equal(stackCsvTables([table, table]).rows.length, 4);
assert.equal(summarizeCsv(table)[0].count, 2);
assert.throws(() => selectColumns(table, ['missing']), CsvRangeError);
const input = 'id,note\\r\\n001,"Łódź, \\"\\"hi\\"\\"\\nnext"\\r\\n';
const chunks = [];
await pipeline(
  stringifyCsvStream(parseCsvStream(Readable.from([...Buffer.from(input)].map(byte => Buffer.from([byte]))))),
  new Writable({write(chunk, _encoding, callback) { chunks.push(chunk); callback(); }}),
);
assert.deepEqual(parseCsv(Buffer.concat(chunks).toString()), parseCsv(input));
assert.deepEqual(await querySqlite(':memory:', 'SELECT 42 AS value'), {headers: ['value'], rows: [[42n]]});
const require = createRequire(import.meta.url);
for (const driver of ['pg', 'mysql2', 'mssql', 'oracledb']) {
  assert.throws(() => require.resolve(driver), {code: 'MODULE_NOT_FOUND'});
}
await assert.rejects(querySql('postgresql://localhost/data', 'SELECT 1'), CsvSqlError);
`;

const typeSmoke = `
import { parseCsv, parseCsvStream, selectColumns, CsvRangeError } from 'simple-csv-tools';
import type { CsvParseOptions, CsvRow, CsvTableData } from 'simple-csv-tools';
import { geoJsonToCsv, fixedWidthRowsAsync } from 'simple-csv-tools/convert';
import type { GeoJsonFeatureCollection, FixedWidthField } from 'simple-csv-tools/convert';
import { querySqlite, streamSql } from 'simple-csv-tools/sql';
import type { SqlQueryResult, SqlQueryEvent } from 'simple-csv-tools/sql';
const options: CsvParseOptions = {delimiter: ';', doubleQuote: false};
const rows: CsvRow[] = parseCsv('id;name\\n001;Ada\\n', options);
const table: CsvTableData = {headers: rows[0] ?? [], rows: rows.slice(1)};
selectColumns(table, ['id']);
const stream: AsyncIterable<CsvRow> = parseCsvStream((async function* () { yield new Uint8Array(); })());
const feature: GeoJsonFeatureCollection = {type: 'FeatureCollection', features: []};
geoJsonToCsv(feature);
const fields: FixedWidthField[] = [];
fixedWidthRowsAsync((async function* () { yield new Uint8Array(); })(), 'name,start,length\\nname,0,4\\n');
const result: Promise<SqlQueryResult | undefined> = querySqlite(':memory:', 'SELECT 1');
const events: AsyncIterable<SqlQueryEvent> = streamSql('postgresql://localhost/data', 'SELECT 1');
const error: Error = new CsvRangeError('ERR_CSV_INVALID_VALUE', 'invalid');
void [stream, result, events, error, fields];
// @ts-expect-error Delimiters must be strings.
parseCsv('', {delimiter: 1});
// @ts-expect-error Column selectors must be names or indices.
selectColumns(table, [true]);
`;

type CliCase = {
  args: string[];
  input?: string;
  stdout: string | RegExp;
};

const operations: Record<string, CliCase> = {
  'simple-csv-clean': {
    args: ['--length-mismatch', 'users.csv'],
    stdout: 'id,name,score,team\n001,Ada,10,core\n002,Grace,12,tools',
  },
  'simple-csv-cut': {
    args: ['-c', 'name', '-'],
    input: 'name,score\nAda,10\n',
    stdout: 'name\nAda',
  },
  'simple-csv-dedupe': {
    args: ['-c', 'id', '-'],
    input: 'id,name\n1,Ada\n1,Ada\n',
    stdout: 'id,name\n1,Ada',
  },
  'simple-csv-diff': {
    args: ['-c', 'id', 'users.csv', '-'],
    input: 'id,name,score,team\n001,Ada,11,core\n002,Grace,12,tools\n',
    stdout: 'change,id,column,before,after\nchanged,001,score,10,11',
  },
  'simple-csv-format': { args: ['-T', 'users.csv'], stdout: /id\tname\tscore\tteam\n001\tAda/ },
  'simple-csv-grep': {
    args: ['-c', 'team', '-m', 'core', 'users.csv'],
    stdout: 'id,name,score,team\n001,Ada,10,core',
  },
  'simple-csv-join': {
    args: ['-I', '-c', 'id', 'users.csv', 'labels.csv'],
    stdout: /001,Ada,10,core,active/,
  },
  'simple-csv-json': { args: ['-I', 'users.csv'], stdout: /"id": "001"/ },
  'simple-csv-js': {
    args: ['users.csv'],
    input: 'console.log([...reader].length)\n.exit\n',
    stdout: /3\n/,
  },
  'simple-csv-look': { args: ['-I', 'users.csv'], stdout: /\| 001\s+\| Ada/ },
  'simple-csv-sort': {
    args: ['-I', '-c', 'name', '-r', 'users.csv'],
    stdout: /^id,name,score,team\n002,Grace/,
  },
  'simple-csv-sql': {
    args: ['-I', '--query', "SELECT name FROM users WHERE score = '12'", 'users.csv'],
    stdout: 'name\nGrace',
  },
  'simple-csv-stack': {
    args: ['users.csv', 'users.csv'],
    stdout: /002,Grace,12,tools\n001,Ada,10,core/,
  },
  'simple-csv-stat': { args: ['--count', 'users.csv'], stdout: '2' },
  'simple-csv-in2csv': { args: ['-f', 'json', 'records.json'], stdout: 'name,score\nAda,10' },
  'simple-csv-sql2csv': {
    args: ['--db', 'sqlite:///:memory:', '--query', "SELECT 'Ada' AS name"],
    stdout: 'name\nAda',
  },
};

export const verifyInstalledPackage = async (directory: string, bins: string[]): Promise<void> => {
  await Promise.all([
    writeFile(join(directory, 'library.mjs'), librarySmoke),
    writeFile(join(directory, 'types.mts'), typeSmoke),
    writeFile(
      join(directory, 'users.csv'),
      'id,name,score,team\n001,Ada,10,core\n002,Grace,12,tools\n',
    ),
    writeFile(join(directory, 'labels.csv'), 'id,status\n001,active\n002,inactive\n'),
    writeFile(join(directory, 'records.json'), '[{"name":"Ada","score":10}]'),
  ]);
  await assert.rejects(access(join(directory, 'node_modules/simple-csv-tools/src')));
  await execa(process.execPath, ['library.mjs'], { cwd: directory });
  const readme = await readFile(join(directory, 'node_modules/simple-csv-tools/README.md'), 'utf8');
  const recipes = [...readme.matchAll(/```ts\r?\n([\s\S]*?)\r?\n```/g)];
  const streamInput = 'id,note\n001,"first\nsecond"\n';
  const expectedOutputs = [
    'name\nAda\nGrace\n',
    '001\n',
    'Ada\n',
    '',
    'name;score\nAda;10\n',
    `true\n${JSON.stringify('"id"\t"note"\r\n"001"\t"first\nsecond"\r\n')}\n`,
    'name,score\nAda,10\n',
    'name,id\nAda,001\n,002\n',
    '[{"id":"007","score":10,"active":true}]\n',
    streamInput,
    'name,score\nGrace,12\n',
    '[["Ada"],["Grace"]]\n[["Grace","12"]]\n[["Grace","12"],["Ada","10"]]\n',
    'integer\n11\n',
    '[{"key":["1"],"column":"qty","before":"5","after":"6"}]\n[["3","1"]]\n',
    '[["Ada","10"],["Grace","0"]]\n[["1","Ada","10"]]\n[["Ada",""],["","10"]]\n',
    'ERR_CSV_INVALID_VALUE\n',
    'name,score\nAda,010\nGrace,012\n',
    'name,score\nAda,010\nGrace,012\n',
    'id,name,geojson,type,longitude,latitude\n,Ada,null,,,\n',
    'First, Second\n',
    '1\n',
    '{"headers":["id"],"rows":[["9007199254740993"]]}\n',
    '',
  ];
  assert.equal(recipes.length, expectedOutputs.length, 'README library recipe count');
  const recipeFiles: string[] = [];
  await writeFile(join(directory, 'input.csv'), streamInput);
  await writeFile(join(directory, 'customers.fixed'), 'Ada     010\nGrace   012\n');
  await copyFile(
    new URL('../tests/fixtures/simple.xlsx', import.meta.url),
    join(directory, 'customers.xlsx'),
  );
  for (const [index, recipe] of recipes.entries()) {
    const filename = `readme-${index + 1}.mts`;
    assert.ok(recipe[1]);
    await writeFile(join(directory, filename), recipe[1]);
    recipeFiles.push(filename);
    const result = await execa(process.execPath, [filename], {
      cwd: directory,
      stripFinalNewline: false,
    });
    assert.equal(result.stdout, expectedOutputs[index], filename);
  }
  assert.equal(await readFile(join(directory, 'output.csv'), 'utf8'), streamInput);
  await execa(
    process.execPath,
    [
      join(directory, 'node_modules/typescript/bin/tsc'),
      '--strict',
      '--noEmit',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      '--target',
      'ES2022',
      '--types',
      'node',
      'types.mts',
      ...recipeFiles,
    ],
    { cwd: directory },
  );

  assert.deepEqual([...bins].sort(), Object.keys(operations).sort());
  for (const bin of bins) {
    const executable = join(
      directory,
      'node_modules/.bin',
      `${bin}${process.platform === 'win32' ? '.cmd' : ''}`,
    );
    const help = await execa(executable, ['--help'], { cwd: directory });
    assert.match(help.stdout, new RegExp(bin));
    assert.equal(help.stderr, '');
    const operation = operations[bin];
    assert.ok(operation);
    const result = await execa(executable, operation.args, {
      cwd: directory,
      input: operation.input,
      env: { NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
    });
    if (typeof operation.stdout === 'string') assert.equal(result.stdout, operation.stdout, bin);
    else assert.match(result.stdout, operation.stdout, bin);
    if (bin === 'simple-csv-js') assert.match(result.stderr, /loaded "users.csv" as reader/);
    else assert.equal(result.stderr, '', `${bin} stderr`);
  }
  process.stdout.write(
    `installed package passed: API, types, ${recipes.length} README recipes, ${bins.length} CLI help/operations, no SQL peers\n`,
  );
};
