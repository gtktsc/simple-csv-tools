import { describe, expect, it } from 'vitest';

import { rawCsvjsonResult, rawRowToObject } from '@cli/commands/csvjson/raw';
import type { CliContext } from '@cli/run';
import type { CsvjsonArgs } from '@csv-types/csvjson';
import type { CsvDialectOptions } from '@services/parsing/csv';

const context: CliContext = { cwd: process.cwd(), env: {} };

const args = (overrides: Partial<CsvjsonArgs> = {}): CsvjsonArgs => ({
  _: [],
  stream: true,
  ...overrides,
});

const parseObject = (value: string): Record<string, unknown> =>
  JSON.parse(value) as Record<string, unknown>;

const dialect = (overrides: Partial<CsvDialectOptions> = {}): CsvDialectOptions => ({
  delimiter: ',',
  quotechar: '"',
  ...overrides,
});

describe('raw csvjson conversion', () => {
  it('preserves duplicate ordering, missing cells, nulls, and exact numeric tokens', () => {
    expect(rawRowToObject(['id', 'id', 'missing'], [1, 2, null])).toEqual({
      __simpleCsvToolsOrderedObject: [
        ['id', { __simpleCsvToolsRawJson: '2.0', keyString: '2.0' }],
        ['missing', null],
      ],
    });
    expect(rawRowToObject(['present', 'absent'], ['x'])).toEqual({
      __simpleCsvToolsOrderedObject: [
        ['present', 'x'],
        ['absent', null],
      ],
    });
  });

  it('uses ordinary CSV parsing outside raw quoting modes', () => {
    const result = rawCsvjsonResult('a,b\n1,2\n', dialect(), args(), [], context);
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseObject(result.stdout)).toEqual({ a: '1', b: '2' });
  });

  it('implements quote-nonnumeric and quote-notnull numeric semantics', () => {
    const nonnumeric = rawCsvjsonResult(
      '"id","value","empty"\n1,2.50,\n',
      dialect({ quoting: 2 }),
      args(),
      [],
      context,
    );
    expect(parseObject(nonnumeric.stdout)).toEqual({ id: 1, value: 2.5, empty: '' });
    expect(nonnumeric.stdout).toContain('"id": 1.0');

    const notNull = rawCsvjsonResult(
      '"id","value"\n1,\n',
      dialect({ quoting: 4 }),
      args(),
      [],
      context,
    );
    expect(parseObject(notNull.stdout)).toEqual({ id: 1, value: null });
  });

  it('implements quote-strings null semantics and numeric/null header names', () => {
    const strings = rawCsvjsonResult(
      'id,value\n1,\n',
      dialect({ quoting: 5 }),
      args(),
      [],
      context,
    );
    expect(parseObject(strings.stdout)).toEqual({ id: '1', value: null });

    const headers = rawCsvjsonResult('1,\n2,3\n', dialect({ quoting: 4 }), args(), [], context);
    expect(parseObject(headers.stdout)).toEqual({ '1.0': 2, null: 3 });
  });

  it.each(['\u00a0', '\u3000', '\u000b'])(
    'preserves additional whitespace in raw fields: %j',
    (padding) => {
      const result = rawCsvjsonResult(
        `id,value\n1, ${padding}text\n2, ${padding}"quoted"\n`,
        dialect({ quoting: 5, skipInitialSpace: true }),
        args(),
        [],
        context,
      );
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(result.stdout.trimEnd().split('\n').map(parseObject)).toEqual([
        { id: '1', value: `${padding}text` },
        { id: '2', value: `${padding}"quoted"` },
      ]);
    },
  );

  it('keeps raw ASCII trimming and quoted multiline fields unchanged', () => {
    const result = rawCsvjsonResult(
      ' "id", \t"value", "empty"\n 1, \t" first,\n second ", \n',
      dialect({ quoting: 5, skipInitialSpace: true }),
      args(),
      [],
      context,
    );
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseObject(result.stdout)).toEqual({
      id: '1',
      value: ' first,\n second ',
      empty: null,
    });
  });

  it.each([2, 4, 5])('preserves raw blank and empty-quoted rows in mode %i', (quoting) => {
    const result = rawCsvjsonResult(
      '"value"\r\n \t\r\n""\r\n\r\n ',
      dialect({ quoting, skipInitialSpace: true }),
      args(),
      [],
      context,
    );
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(result.stdout.trimEnd().split('\n').map(parseObject)).toEqual([
      { value: quoting === 2 ? '' : null },
      { value: '' },
      { value: null },
    ]);
  });

  it.each([
    { delimiter: ';', quotechar: "'" },
    { delimiter: '💠', quotechar: '🟡' },
  ])('preserves raw custom syntax with initial spaces: $delimiter', (syntax) => {
    const { delimiter, quotechar } = syntax;
    const result = rawCsvjsonResult(
      `\uFEFF ${quotechar}id${quotechar}${delimiter} ${quotechar}value${quotechar}\n` +
        ` 1${delimiter} \t${quotechar}a\\${quotechar}b${delimiter}first\n second${quotechar}\n`,
      dialect({ ...syntax, escapechar: '\\', quoting: 5, skipInitialSpace: true }),
      args(),
      [],
      context,
    );
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(parseObject(result.stdout)).toEqual({
      id: '1',
      value: `a${quotechar}b${delimiter}first\n second`,
    });
  });

  it('preserves relaxed closing-quote suffixes and a quoted field ending at EOF', () => {
    const result = rawCsvjsonResult(
      'id,value\n1, "a"suffix\n2, "b"',
      dialect({ quoting: 5, skipInitialSpace: true }),
      args(),
      [],
      context,
    );
    expect(result).toMatchObject({ exitCode: 0, stderr: '' });
    expect(result.stdout.trimEnd().split('\n').map(parseObject)).toEqual([
      { id: '1', value: '"a"suffix' },
      { id: '2', value: 'b' },
    ]);
  });

  it('preserves completed escaped fields before a trailing-escape quoting error', () => {
    const result = rawCsvjsonResult(
      'id,value\n1, "a\\tb"\n2, "missing\\',
      dialect({ escapechar: '\\', quoting: 5, skipInitialSpace: true }),
      args(),
      [],
      context,
    );
    expect(result.exitCode).toBe(1);
    expect(parseObject(result.stdout)).toEqual({ id: '1', value: 'atb' });
    expect(result.stderr).toBe(
      'Quote Not Closed: the parsing is finished with an opening quote at line 3\n',
    );
  });

  it.each([' \uFEFFid', '\uFEFF\uFEFFid'])(
    'preserves a data BOM exposed by initial-space preparation: %j',
    (header) => {
      const result = rawCsvjsonResult(
        `${header},value\n1,text\n`,
        dialect({ quoting: 5, skipInitialSpace: true }),
        args(),
        [],
        context,
      );
      expect(result).toMatchObject({ exitCode: 0, stderr: '' });
      expect(parseObject(result.stdout)).toEqual({ '\uFEFFid': '1', value: 'text' });
    },
  );

  it.each(['id\n \r"unterminated', 'id\r\n \n"unterminated'])(
    'preserves physical error lines after trimmed newlines: %j',
    (input) => {
      const result = rawCsvjsonResult(
        input,
        dialect({ quoting: 5, skipInitialSpace: true, stdinTextMode: true }),
        args(),
        [],
        context,
      );
      expect(result).toMatchObject({ exitCode: 1, stdout: '' });
      expect(result.stderr).toContain('opening quote at line 3');
    },
  );

  it('normalizes BOM, CRLF, blank records, and stdin text newlines', () => {
    const result = rawCsvjsonResult(
      '\uFEFF"name","note"\r\n"a","first\r\nsecond"\r\n\r\n',
      dialect({ quoting: 5, stdinTextMode: true }),
      args({ addBom: true }),
      [],
      context,
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout.startsWith('\uFEFF')).toBe(true);
    expect(result.stdout).toContain('first\\n\\nsecond');
  });

  it('returns deterministic errors for empty and invalid numeric input', () => {
    const empty = rawCsvjsonResult(
      '',
      dialect({ quoting: 2 }),
      args({ addBom: true }),
      [],
      context,
    );
    expect(empty).toMatchObject({ exitCode: 1, stdout: '\uFEFF' });
    expect(empty.stderr).toContain('StopIteration');

    const invalid = rawCsvjsonResult(
      '"value"\nnot-a-number\n',
      dialect({ quoting: 2 }),
      args(),
      [],
      context,
    );
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stderr).toContain('could not convert string to float');
  });

  it('creates raw GeoJSON points, ids, properties, and null geometries', () => {
    const result = rawCsvjsonResult(
      '"id","lat","lon","name","score","empty"\n1,50,20,"A",5,0\n2,0,20,"B",0,0\n',
      dialect({ quoting: 2 }),
      args({ lat: 'lat', lon: 'lon', key: 'id' }),
      [],
      context,
    );
    const lines = result.stdout.trim().split('\n').map(parseObject);
    expect(lines[0]).toEqual({
      type: 'Feature',
      properties: { name: 'A', score: 5 },
      id: 1,
      geometry: { type: 'Point', coordinates: [20, 50] },
    });
    expect(lines[1].geometry).toBeNull();
  });

  it('supports explicit raw geometry and reports selector/value errors', () => {
    const geometry = rawCsvjsonResult(
      'id,geometry\n1,"{""type"":""Point"",""coordinates"":[1,2]}"\n',
      dialect({ quoting: 5 }),
      args({ lat: 'id', lon: 'id', geometry: 'geometry' }),
      [],
      context,
    );
    expect(geometry.exitCode).toBe(0);
    expect(parseObject(geometry.stdout).geometry).toEqual({ type: 'Point', coordinates: [1, 2] });

    const missing = rawCsvjsonResult(
      'id,lat,lon\n1,2,3\n',
      dialect({ quoting: 5 }),
      args({ lat: 'missing', lon: 'lon', addBom: true }),
      [],
      context,
    );
    expect(missing).toMatchObject({ exitCode: 1, stdout: '\uFEFF' });

    const numericGeometry = rawCsvjsonResult(
      '"id","geometry"\n1,2\n',
      dialect({ quoting: 2 }),
      args({ lat: 'id', lon: 'id', geometry: 'geometry' }),
      [],
      context,
    );
    expect(numericGeometry.stderr).toContain('JSON object must be str');

    const nullGeometry = rawCsvjsonResult(
      '"id","geometry"\n1,\n',
      dialect({ quoting: 2 }),
      args({ lat: 'id', lon: 'id', geometry: 'geometry' }),
      [],
      context,
    );
    expect(nullGeometry.stderr).toContain('JSONDecodeError: Expecting value');
  });

  it('reports missing coordinates and wider truthy rows after prior output', () => {
    const missingCoordinate = rawCsvjsonResult(
      'id,lat,lon\n1,50\n',
      dialect({ quoting: 5 }),
      args({ lat: 'lat', lon: 'lon' }),
      [],
      context,
    );
    expect(missingCoordinate.stderr).toContain('IndexError');

    const wider = rawCsvjsonResult(
      'id,lat,lon\n1,50,20\n2,51,21,extra\n',
      dialect({ quoting: 5 }),
      args({ lat: 'lat', lon: 'lon' }),
      [],
      context,
    );
    expect(wider.exitCode).toBe(1);
    expect(wider.stdout).toContain('"coordinates": [20.0, 50.0]');
    expect(wider.stderr).toContain('IndexError');
  });

  it('returns null geometry when longitude is not numeric', () => {
    const result = rawCsvjsonResult(
      'id,lat,lon\n1,50,invalid\n',
      dialect({ quoting: 5 }),
      args({ lat: 'lat', lon: 'lon' }),
      [],
      context,
    );

    expect(parseObject(result.stdout).geometry).toBeNull();
  });

  it('preserves standard CSV parser errors and completed raw records', () => {
    const standard = rawCsvjsonResult(
      'id\n1\r2\n',
      dialect({ stdinTextMode: true }),
      args(),
      [],
      context,
    );
    expect(standard.exitCode).toBe(1);
    expect(standard.stdout).toBe('');

    const verification = rawCsvjsonResult(
      'id\n1\r2\n',
      dialect({ quoting: 5, stdinTextMode: true }),
      args(),
      [],
      context,
    );
    expect(verification.exitCode).toBe(1);
    expect(verification.stderr).not.toBe('');
  });

  it('returns non-CSV parsing errors from raw preparation and verification', () => {
    const preparation = rawCsvjsonResult(
      'id\n1\n',
      dialect({ delimiter: 'xx' }),
      args(),
      [],
      context,
    );
    expect(preparation.exitCode).toBe(1);

    const verification = rawCsvjsonResult(
      'id\nlong\n',
      dialect({ quoting: 5, maxfieldsize: 1 }),
      args(),
      [],
      context,
    );
    expect(verification.exitCode).toBe(1);
    expect(verification.stderr).toContain('FieldSizeLimitError');
  });
});
