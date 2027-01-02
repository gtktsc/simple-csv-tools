import { describe, expect, it, vi } from 'vitest';

import { in2csv, in2csvStream } from '@cli/commands/in2csv';
import { collectCliStreamResult } from '@cli/run';
import { parseJson } from '@helpers/json-values';

import {
  fixedToCsv,
  FixedWidthDecodeError,
  FixedWidthError,
  type FixedWidthInput,
  FixedWidthReader,
  FixedWidthRowParser,
  fixedWidthRows,
  fixedWidthRowsAsync,
  GeoJsonConversionError,
  geoJsonTextToCsv,
  geoJsonTextToRows,
  geoJsonToCsv,
  geoJsonToRows,
  guessFormat,
  SchemaDecoder,
} from '../../src/api/convert.js';
import { fixturePath, repoRoot, runCommand } from '../helpers/run-command.js';

const fixedSchema =
  'column,start,length\n' +
  'text,0,18\n' +
  'date,18,10\n' +
  'integer,29,4\n' +
  'boolean,33,5\n' +
  'float,38,11\n' +
  'time,50,8\n' +
  'datetime,58,19\n' +
  'empty_column,77,2\n';

const fixedInput =
  'Chicago Reader    1971-01-01 40  True 1.0          4:14:001971-01-01T04:14:00\n' +
  'Chicago Sun-Times 1948-01-01 63  True 1.24        14:57:131948-01-01T14:57:13\n' +
  'Chicago Tribune   1920-01-01 164 False41800000.01, 0:00:001920-01-01T00:00:00  \n' +
  'Row with blanks\n';

const fixedCsv =
  'text,date,integer,boolean,float,time,datetime,empty_column\n' +
  'Chicago Reader,1971-01-01,40,True,1.0,4:14:00,1971-01-01T04:14:00,\n' +
  'Chicago Sun-Times,1948-01-01,63,True,1.24,14:57:13,1948-01-01T14:57:13,\n' +
  'Chicago Tribune,1920-01-01,164,False,41800000.01,0:00:00,1920-01-01T00:00:00,\n' +
  'Row with blanks,,,,,,,\n';

const upstreamGuessCases = [
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_fixed',
    filename: 'testdata',
    expected: 'fixed',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_xls',
    filename: 'testdata.xls',
    expected: 'xls',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_xls_uppercase',
    filename: 'testdata.XLS',
    expected: 'xls',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_xlsx',
    filename: 'testdata.xlsx',
    expected: 'xlsx',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_csv',
    filename: 'testdata.csv',
    expected: 'csv',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_dbf',
    filename: 'testdata.dbf',
    expected: 'dbf',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_json',
    filename: 'testdata.json',
    expected: 'json',
  },
  {
    upstreamId: 'tests/test_convert/test_convert.py::TestConvert::test_guess_invalid',
    filename: 'testdata.invalid',
    expected: undefined,
  },
] as const;

describe('guessFormat', () => {
  for (const testCase of upstreamGuessCases) {
    it(testCase.upstreamId, () => {
      expect(guessFormat(testCase.filename)).toBe(testCase.expected);
    });
  }

  it('maps JavaScript extensions to JSON without guessing explicit-only JSON formats', () => {
    expect(guessFormat('records.js')).toBe('json');
    expect(guessFormat('layout.fixed')).toBe('fixed');
    expect(guessFormat('Budget.ODS')).toBe('ods');
    expect(guessFormat('records.geojson')).toBeUndefined();
    expect(guessFormat('records.ndjson')).toBeUndefined();
  });
});

describe('in2csv format precedence', () => {
  it('prefers schema over key for buffered and streaming handlers', async () => {
    const argv = [
      '--schema',
      fixturePath('fixed_schema.csv'),
      '--key',
      'ignored',
      fixturePath('fixed_width.txt'),
    ];
    const context = { cwd: repoRoot, env: {} };

    const [buffered, streamed] = await Promise.all([
      runCommand(in2csv, argv, context),
      collectCliStreamResult(in2csvStream(argv, context)),
    ]);

    expect(buffered).toEqual({
      exitCode: 0,
      stdout: 'name,age\nAlice,030\nBob,041\n',
      stderr: '',
    });
    expect(streamed).toEqual(buffered);
  });
});

describe('GeoJSON conversion API', () => {
  const rootTypeFunction = () => {
    return 1;
  };

  it('converts raw text without losing property order or arbitrary-size integers', () => {
    const input =
      '{"type":"FeatureCollection","features":[{"properties":{"b":1,"1":9007199254740993},' +
      '"geometry":{"b":1,"1":9007199254740993}}]}';

    expect(geoJsonTextToRows(input)).toEqual([
      ['id', 'b', '1', 'geojson', 'type', 'longitude', 'latitude'],
      ['', '1', '9007199254740993', '{"b": 1, "1": 9007199254740993}', '', '', ''],
    ]);
    expect(geoJsonTextToCsv(input)).toBe(
      'id,b,1,geojson,type,longitude,latitude\n' +
        ',1,9007199254740993,"{""b"": 1, ""1"": 9007199254740993}",,,\n',
    );
  });

  it("preserves integer tokens too large for JavaScript's numeric mirror", () => {
    const integer = '9'.repeat(400);
    const input =
      `{"type":"FeatureCollection","features":[{"id":${integer},` +
      `"properties":{"value":${integer}},"geometry":{"value":${integer}}}]}`;

    expect(geoJsonTextToRows(input)).toEqual([
      ['id', 'value', 'geojson', 'type', 'longitude', 'latitude'],
      [integer, integer, `{"value": ${integer}}`, '', '', ''],
    ]);
  });

  it('iterates FeatureCollection features', () => {
    expect(geoJsonTextToCsv('{"type":"FeatureCollection","features":{}}')).toBe(
      'id,geojson,type,longitude,latitude\n',
    );
    expect(() => geoJsonTextToRows('{"type":"FeatureCollection","features":"ab"}')).toThrow(
      "AttributeError: 'str' object has no attribute 'get'",
    );
    expect(() => geoJsonTextToRows('{"type":"FeatureCollection","features":null}')).toThrow(
      "TypeError: 'NoneType' object is not iterable",
    );
  });

  it.each([
    {
      input: [],
      message: 'TypeError: JSON document is not valid GeoJSON: Root element is not an object.',
    },
    {
      input: {},
      message: 'TypeError: JSON document is not valid GeoJSON: No top-level "type" key.',
    },
    {
      input: { type: 'Feature' },
      message: 'TypeError: Only GeoJSON with root FeatureCollection type is supported. Not Feature',
    },
    {
      input: { type: 'FeatureCollection' },
      message:
        'TypeError: JSON document is not a valid FeatureCollection: No top-level "features" key.',
    },
  ])('validates FeatureCollection input: $message', ({ input, message }) => {
    expect(() => geoJsonToRows(input)).toThrow(GeoJsonConversionError);
    expect(() => geoJsonToRows(input)).toThrow(message);
  });

  it('emits geometry and Point coordinate columns', () => {
    const input = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'waw',
          properties: { name: 'Warsaw', value: 1 },
          geometry: { type: 'Point', coordinates: [21.01, 52.23, 99] },
        },
      ],
    };

    expect(geoJsonToRows(input)).toEqual([
      ['id', 'name', 'value', 'geojson', 'type', 'longitude', 'latitude'],
      [
        'waw',
        'Warsaw',
        '1',
        '{"type": "Point", "coordinates": [21.01, 52.23, 99]}',
        'Point',
        '21.01',
        '52.23',
      ],
    ]);
  });

  it('accepts ordered parsed GeoJSON without losing integer-like or __proto__ keys', () => {
    const input = parseJson(
      '{"type":"FeatureCollection","features":[{"properties":{"b":1,"1":2,"__proto__":"safe"},"geometry":{"b":1,"1":2,"a":9007199254740993}}]}',
      { preserveNumberText: true, preserveObjectOrder: true },
    );

    expect(geoJsonToRows(input)).toEqual([
      ['id', 'b', '1', '__proto__', 'geojson', 'type', 'longitude', 'latitude'],
      ['', '1', '2', 'safe', '{"b": 1, "1": 2, "a": 9007199254740993}', '', '', ''],
    ]);
  });

  it('serializes nested object and array properties', () => {
    const input = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { meta: { rank: 1 }, tags: ['capital', 'city'] },
          geometry: {
            type: 'LineString',
            coordinates: [
              [1, 2],
              [3, 4],
            ],
          },
        },
      ],
    };

    expect(geoJsonToRows(input)).toEqual([
      ['id', 'meta', 'tags', 'geojson', 'type', 'longitude', 'latitude'],
      [
        '',
        '{"rank": 1}',
        "['capital', 'city']",
        '{"type": "LineString", "coordinates": [[1, 2], [3, 4]]}',
        'LineString',
        '',
        '',
      ],
    ]);
  });

  it('preserves null geometry output', () => {
    const input = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', id: 'n1', properties: { name: 'Nowhere' }, geometry: null }],
    };

    expect(geoJsonToRows(input)).toEqual([
      ['id', 'name', 'geojson', 'type', 'longitude', 'latitude'],
      ['n1', 'Nowhere', 'null', '', '', ''],
    ]);
    expect(geoJsonToCsv(input)).toBe(
      'id,name,geojson,type,longitude,latitude\nn1,Nowhere,null,,,\n',
    );
  });

  it('requires every feature to expose a geometry key', () => {
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {} }],
      }),
    ).toThrow(new GeoJsonConversionError("KeyError: 'geometry'"));
  });

  it.each([
    [null, 'None'],
    [true, 'True'],
    [false, 'False'],
    [parseJson('1e400', { preserveNumberText: true }), 'inf'],
    [[1, { nested: true }], "[1, OrderedDict({'nested': True})]"],
    [{ unexpected: true }, "OrderedDict({'unexpected': True})"],
    [12n, '12'],
    [Symbol('kind'), 'Symbol(kind)'],
    [rootTypeFunction, Function.prototype.toString.call(rootTypeFunction)],
  ])('uses stable scalar text for unsupported root type %#', (type, rendered) => {
    expect(() => geoJsonToRows({ type, features: [] })).toThrow(
      `TypeError: Only GeoJSON with root FeatureCollection type is supported. Not ${rendered}`,
    );
  });

  it('normalizes preserved numbers and non-JSON JavaScript values deterministically', () => {
    const exact = parseJson('12345678901234567890', { preserveNumberText: true });
    const featureFunction = () => {
      return true;
    };
    const input = {
      type: 'FeatureCollection',
      features: [
        {
          id: { nested: true },
          properties: {
            exact,
            missing: undefined,
            nil: null,
            bool: false,
            bigint: 7n,
            symbol: Symbol('value'),
            callable: featureFunction,
            nested: { exact, missing: undefined, bigint: 7n },
          },
          geometry: { type: 'Point', coordinates: [exact, undefined] },
        },
      ],
    };

    expect(geoJsonToRows(input)).toEqual([
      [
        'id',
        'exact',
        'missing',
        'nil',
        'bool',
        'bigint',
        'symbol',
        'callable',
        'nested',
        'geojson',
        'type',
        'longitude',
        'latitude',
      ],
      [
        "OrderedDict({'nested': True})",
        '12345678901234567890',
        '',
        '',
        'False',
        '7',
        'Symbol(value)',
        Function.prototype.toString.call(featureFunction),
        '{"exact": 12345678901234567890, "missing": null, "bigint": null}',
        '{"type": "Point", "coordinates": [12345678901234567890, null]}',
        'Point',
        '12345678901234567890',
        '',
      ],
    ]);
  });

  it('renders native non-finite and fallback scalars through every GeoJSON output path', () => {
    const input = {
      type: 'FeatureCollection',
      features: [
        {
          id: -Infinity,
          properties: {
            nested: { nan: Number.NaN, infinity: Infinity, negativeInfinity: -Infinity },
            values: [false, Symbol('marker')],
          },
          geometry: 0,
        },
      ],
    };

    expect(geoJsonToRows(input)).toEqual([
      ['id', 'nested', 'values', 'geojson', 'type', 'longitude', 'latitude'],
      [
        '-inf',
        '{"nan": NaN, "infinity": Infinity, "negativeInfinity": -Infinity}',
        '[False, Symbol(marker)]',
        '0',
        '',
        '',
        '',
      ],
    ]);
  });

  it.each([
    { feature: true, Type: 'bool' },
    { feature: 1, Type: 'int' },
    { feature: 1.5, Type: 'float' },
    { feature: [1], Type: 'list' },
    { feature: Symbol('feature'), Type: 'symbol' },
  ])('reports type $Type for invalid feature values', ({ feature, Type }) => {
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [feature],
      }),
    ).toThrow(`AttributeError: '${Type}' object has no attribute 'get'`);
  });

  it('preserves an explicit undefined geometry', () => {
    expect(
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ geometry: undefined }],
      }),
    ).toEqual([
      ['id', 'geojson', 'type', 'longitude', 'latitude'],
      ['', '', '', '', ''],
    ]);
  });

  it('preserves unpack errors for missing Point coordinates', () => {
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ geometry: { type: 'Point', coordinates: [] } }],
      }),
    ).toThrow('ValueError: not enough values to unpack (expected 2, got 0)');
  });

  it('preserves iterable and feature shape errors', () => {
    expect(() => geoJsonToRows({ type: 'FeatureCollection', features: { feature: true } })).toThrow(
      "AttributeError: 'str' object has no attribute 'get'",
    );
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ properties: null, geometry: null }],
      }),
    ).toThrow("AttributeError: 'NoneType' object has no attribute 'keys'");
    expect(() =>
      geoJsonToRows({ type: 'FeatureCollection', features: [{ geometry: 'point' }] }),
    ).toThrow("AttributeError: 'str' object has no attribute 'get'");
  });

  it('accepts string Point coordinates and rejects unsupported coordinate containers', () => {
    expect(
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ geometry: { type: 'Point', coordinates: 'xy' } }],
      }),
    ).toEqual([
      ['id', 'geojson', 'type', 'longitude', 'latitude'],
      ['', '{"type": "Point", "coordinates": "xy"}', 'Point', 'x', 'y'],
    ]);
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ geometry: { type: 'Point', coordinates: {} } }],
      }),
    ).toThrow('KeyError: slice(0, 2, None)');
    expect(() =>
      geoJsonToRows({
        type: 'FeatureCollection',
        features: [{ geometry: { type: 'Point', coordinates: null } }],
      }),
    ).toThrow("TypeError: 'NoneType' object is not subscriptable");
  });
});

describe('fixed-width conversion API', () => {
  const collectAsyncRows = async (
    input: AsyncIterable<Uint8Array>,
    schema: string,
    options: { encoding?: string; skipLines?: number } = {},
  ): Promise<string[][]> => {
    const rows: string[][] = [];
    for await (const row of fixedWidthRowsAsync(input, schema, options)) rows.push(row);
    return rows;
  };

  it('exposes a lazy header-first FixedWidthReader', () => {
    const schema = 'column,start,length\nname,0,1\nvalue,1,1\n';
    let consumed = 0;
    function* input(): IterableIterator<string> {
      consumed += 1;
      yield 'A1\n';
      consumed += 1;
      yield 'B2\n';
    }

    const reader = new FixedWidthReader(input(), schema);

    expect(consumed).toBe(0);
    expect(reader[Symbol.iterator]()).toBe(reader);
    expect(reader.next()).toEqual({ done: false, value: ['name', 'value'] });
    expect(consumed).toBe(0);
    expect(reader.next()).toEqual({ done: false, value: ['A', '1'] });
    expect(consumed).toBe(1);
    expect(reader.next()).toEqual({ done: false, value: ['B', '2'] });
    expect(consumed).toBe(2);
    expect(reader.next()).toEqual({ done: true, value: undefined });
  });

  it('decodes Latin-1 byte chunks when fixedToCsv receives an encoding', () => {
    const schema = 'column,start,length\nname,0,4\nvalue,4,1\n';
    const input = [Uint8Array.from([0x63, 0x61, 0x66]), Uint8Array.from([0xe9, 0x31, 0x0a])];

    expect(fixedToCsv(input, schema, { encoding: 'latin1' })).toBe('name,value\ncafé,1\n');
  });

  it('decodes a UTF-8 code point split across byte chunks', () => {
    const schema = 'column,start,length\nemoji,0,1\nletter,1,1\n';
    const input = [Uint8Array.from([0xf0, 0x9f]), Uint8Array.from([0x98, 0x80, 0x41, 0x0a])];

    expect(fixedToCsv(input, schema, { encoding: 'utf-8' })).toBe('emoji,letter\n😀,A\n');
  });

  it('rejects malformed and incomplete encoded byte streams', () => {
    const schema = 'column,start,length\nvalue,0,1\n';

    expect(() =>
      fixedToCsv([Uint8Array.from([0xff, 0x0a])], schema, { encoding: 'utf-8' }),
    ).toThrow(FixedWidthDecodeError);
    expect(() =>
      fixedToCsv([Uint8Array.from([0xf0, 0x9f, 0x98])], schema, { encoding: 'utf-8' }),
    ).toThrow(FixedWidthDecodeError);
    expect(fixedToCsv([Buffer.from('�\n')], schema, { encoding: 'utf-8' })).toBe('value\n�\n');
  });

  it('strips UTF-8-SIG BOMs and preserves final unterminated byte rows', () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    const input = [Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('A1')])];

    expect(fixedToCsv(input, schema, { encoding: 'utf-8-sig' })).toBe('a,b\nA,1\n');
    expect(() => fixedToCsv([Buffer.from('A1\n')], schema, { encoding: 'utf-7' })).toThrow(
      'Strict incremental decoding is not available for encoding: utf-7',
    );
  });

  it('streams async byte rows across CRLF chunks and applies skip-lines', async () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('A1\r');
      yield Buffer.from('\nB2');
    }

    await expect(collectAsyncRows(input(), schema, { skipLines: 1 })).resolves.toEqual([
      ['a', 'b'],
      ['B', '2'],
    ]);
    await expect(collectAsyncRows(input(), schema, { skipLines: 3 })).resolves.toEqual([
      ['a', 'b'],
    ]);
  });

  it('closes async byte input when a fixed-width consumer stops early', async () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    let closed = false;
    async function* input(): AsyncGenerator<Uint8Array> {
      try {
        yield Buffer.from('A1\n');
        await new Promise<never>(() => {
          // The promise stays pending until the consumer closes the generator.
        });
      } finally {
        closed = true;
      }
    }

    const source = input();
    const returnSpy = vi.spyOn(source, 'return');
    const rows = fixedWidthRowsAsync(source, schema);
    expect(await rows.next()).toEqual({ done: false, value: ['a', 'b'] });
    expect(await rows.next()).toEqual({ done: false, value: ['A', '1'] });

    await rows.return?.();

    expect(closed).toBe(true);
    expect(returnSpy).toHaveBeenCalledTimes(1);
  });

  it('closes async byte input when fixed-width schema parsing throws', async () => {
    let closed = false;
    async function* input(): AsyncGenerator<Uint8Array> {
      try {
        yield Buffer.from('skip\n');
        await new Promise<never>(() => {
          // The promise stays pending until the consumer closes the generator.
        });
      } finally {
        closed = true;
      }
    }

    const source = input();
    const returnSpy = vi.spyOn(source, 'return');
    const rows = fixedWidthRowsAsync(source, 'column,start,length\nvalue,nope,1\n', {
      skipLines: 1,
    });

    await expect(rows.next()).rejects.toThrow(
      "Error reading schema at line 2: invalid literal for int() with base 10: 'nope'",
    );
    expect(closed).toBe(true);
    expect(returnSpy).toHaveBeenCalledTimes(1);
  });

  it('rejects non-byte values from async byte sources', async () => {
    const schema = 'column,start,length\na,0,1\n';
    async function* input(): AsyncIterable<Uint8Array> {
      yield 'A\n' as unknown as Uint8Array;
    }

    await expect(collectAsyncRows(input(), schema)).rejects.toThrow(
      'fixed-width byte input must contain Uint8Array chunks',
    );
  });

  it.each(['ascii', 'windows-1252', 'gbk', 'utf-16'])(
    'fails closed before async decoding with non-exact codec %s',
    async (encoding) => {
      const schema = 'column,start,length\na,0,1\n';
      async function* input(): AsyncIterable<Uint8Array> {
        yield Buffer.from('A\n');
      }

      await expect(collectAsyncRows(input(), schema, { encoding })).rejects.toThrow(
        `Strict incremental decoding is not available for encoding: ${encoding}`,
      );
    },
  );

  it('rejects restartable mixed input before writing output', () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    let output = '';
    const mixed = ['A1\n', Uint8Array.from([0x42, 0x32, 0x0a])] as unknown as FixedWidthInput;

    expect(() =>
      fixedToCsv(mixed, schema, {
        write: (chunk) => {
          output += chunk;
        },
      }),
    ).toThrow('fixed-width input must not mix text lines and byte chunks');
    expect(output).toBe('');
  });

  it('rejects invalid restartable values and one-shot mixed modes', () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    const invalid = [42] as unknown as FixedWidthInput;
    function* textThenBytes(): IterableIterator<string | Uint8Array> {
      yield 'A1\n';
      yield Uint8Array.from([0x42, 0x32, 0x0a]);
    }
    function* bytesThenText(): IterableIterator<string | Uint8Array> {
      yield Uint8Array.from([0x41, 0x31, 0x0a]);
      yield 'B2\n';
    }

    expect(() => fixedToCsv(invalid, schema)).toThrow(
      'fixed-width input must not mix text lines and byte chunks',
    );
    let output = '';
    expect(() =>
      fixedToCsv(textThenBytes() as unknown as FixedWidthInput, schema, {
        write: (chunk) => {
          output += chunk;
        },
      }),
    ).toThrow('fixed-width input must not mix text lines and byte chunks');
    expect(output).toBe('');
    expect(() => fixedToCsv(bytesThenText() as unknown as FixedWidthInput, schema)).toThrow(
      'fixed-width input must not mix text lines and byte chunks',
    );
  });

  it('excludes mixed iterables from the public input type', () => {
    // @ts-expect-error A fixed-width iterable must have one input mode.
    const mixed: FixedWidthInput = ['A1\n', Uint8Array.from([0x42, 0x32, 0x0a])];
    expect(mixed).toHaveLength(2);
  });

  it('rejects unknown fixed-width byte encodings', () => {
    const schema = 'column,start,length\nname,0,1\nvalue,1,1\n';
    const input = [Uint8Array.from([0x41, 0x31, 0x0a])];

    expect(() => fixedToCsv(input, schema, { encoding: 'not-an-encoding' })).toThrow(
      'LookupError: unknown encoding: not-an-encoding',
    );
  });

  it('does not pull byte input before FixedWidthReader emits its header', () => {
    const schema = 'column,start,length\nname,0,1\nvalue,1,1\n';
    let pulled = 0;
    function* input(): IterableIterator<Uint8Array> {
      pulled += 1;
      yield Uint8Array.from([0x41, 0x31, 0x0a]);
    }

    const reader = new FixedWidthReader(input(), schema, 'latin1');

    expect(pulled).toBe(0);
    expect(reader.next()).toEqual({ done: false, value: ['name', 'value'] });
    expect(pulled).toBe(0);
    expect(reader.next()).toEqual({ done: false, value: ['A', '1'] });
    expect(pulled).toBe(1);
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_fixed', () => {
    expect(fixedToCsv(fixedInput, fixedSchema)).toBe(fixedCsv);
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_fixed_skip_lines', () => {
    expect(fixedToCsv(`\n\n\n${fixedInput}`, fixedSchema, { skipLines: 3 })).toBe(fixedCsv);
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_fixed_no_inference', async () => {
    const result = await runCommand(in2csv, [
      '--no-inference',
      '--format',
      'fixed',
      '--schema',
      fixturePath('fixed_schema.csv'),
      fixturePath('fixed_width.txt'),
    ]);

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'name,age\nAlice,030\nBob,041\n',
      stderr: '',
    });
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_fixed_streaming', () => {
    const lines = fixedInput.match(/[^\n]*\n/g) ?? [];
    let consumed = 0;
    let output = '';
    const writePositions: number[] = [];
    function* input(): Iterable<string> {
      for (const line of lines) {
        consumed += 1;
        yield line;
      }
    }

    const result = fixedToCsv(input(), fixedSchema, {
      write: (chunk) => {
        writePositions.push(consumed);
        output += chunk;
      },
    });

    expect(result).toBe('');
    expect(output).toBe(fixedCsv);
    expect(writePositions).toEqual([4, 4, 4, 4, 4]);
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_schema_decoder_init', () => {
    const decoder = new SchemaDecoder(['column', 'start', 'length']);
    expect(decoder.column).toBe(0);
    expect(decoder.start).toBe(1);
    expect(decoder.length).toBe(2);
    expect(decoder.oneBased).toBeUndefined();
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_schema_decoder_in_action', () => {
    const decoder = new SchemaDecoder(['comment', 'start', 'length', 'column']);

    expect(decoder.decode(['This is a comment', '0', '1', 'column_name'])).toEqual({
      name: 'column_name',
      start: 0,
      length: 1,
    });
    expect(decoder.oneBased).toBe(false);
    expect(decoder.decode(['This is another comment', '1', '5', 'column_name2'])).toEqual({
      name: 'column_name2',
      start: 1,
      length: 5,
    });
    expect(decoder.decode(['yet another comment', '9', '14', 'column_name3'])).toEqual({
      name: 'column_name3',
      start: 9,
      length: 14,
    });
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_one_based_row_decoder', () => {
    const decoder = new SchemaDecoder(['column', 'start', 'length']);

    expect(decoder.decode(['LABEL', '1', '5'])).toEqual({ name: 'LABEL', start: 0, length: 5 });
    expect(decoder.oneBased).toBe(true);
    expect(decoder.decode(['LABEL2', '6', '15'])).toEqual({ name: 'LABEL2', start: 5, length: 15 });
  });

  it('uses integer syntax for fixed-width schema positions', () => {
    const decoder = new SchemaDecoder(['column', 'start', 'length']);

    expect(decoder.decode(['first', '\u0085١\u0085', '٣'])).toEqual({
      name: 'first',
      start: 0,
      length: 3,
    });
    expect(decoder.decode(['second', '٤', '１_０'])).toEqual({
      name: 'second',
      start: 3,
      length: 10,
    });
  });

  it('rejects unsupported integer whitespace in fixed-width schemas', () => {
    expect(() => new FixedWidthRowParser('column,start,length\nfoo,\uFEFF0\uFEFF,1\n')).toThrow(
      "invalid literal for int() with base 10: '\\ufeff0\\ufeff'",
    );
  });

  it('preserves a leading schema BOM when resolving fixed-width columns', () => {
    expect(() => new FixedWidthRowParser('\uFEFFcolumn,start,length\nfoo,0,1\n')).toThrow(
      'A column named "column" must exist in the schema file.',
    );
  });

  it('tests/test_convert/test_fixed.py::TestFixed::test_schematic_line_parser', () => {
    const parser = new FixedWidthRowParser('column,start,length\nfoo,1,5\nbar,6,2\nbaz,8,5');

    expect(parser.headers).toEqual(['foo', 'bar', 'baz']);
    expect(parser.parse('111112233333')).toEqual(['11111', '22', '33333']);
    expect(parser.parse('    1 2    3')).toEqual(['1', '2', '3']);
    expect(parser.parse('1  1  233  3')).toEqual(['1  1', '2', '33  3']);
    expect(parser.parseDict('111112233333')).toEqual({ foo: '11111', bar: '22', baz: '33333' });
  });

  it('counts fixed-width offsets in Unicode code points', () => {
    const parser = new FixedWidthRowParser('column,start,length\nemoji,0,1\nletter,1,1\n');

    expect(parser.parse('😀A')).toEqual(['😀', 'A']);
    expect(parser.parseDict('😀A')).toEqual({ emoji: '😀', letter: 'A' });
  });

  it('strips supported whitespace but preserves BOMs in fixed-width fields', () => {
    const parser = new FixedWidthRowParser('column,start,length\ntext,0,3\nbom,3,3\n');

    expect(parser.parse('\u001cA\u001c\uFEFFB\uFEFF')).toEqual(['A', '\uFEFFB\uFEFF']);
    expect(parser.parse('\u0085A\u0085\uFEFFB\uFEFF')).toEqual(['A', '\uFEFFB\uFEFF']);
  });

  it('reports missing required schema columns', () => {
    expect(() => new SchemaDecoder(['column', 'start'])).toThrow(
      'A column named "length" must exist in the schema file.',
    );
  });

  it('reports malformed schema rows with their source line', () => {
    expect(() => new FixedWidthRowParser('column,start,length\nfoo,nope,1\n')).toThrow(
      "Error reading schema at line 2: invalid literal for int() with base 10: 'nope'",
    );
    expect(() => new FixedWidthRowParser('column,start,length\nfoo,0\n')).toThrow(
      'Error reading schema at line 2: list index out of range',
    );
  });

  it('validates skip line counts and treats negative counts as zero', () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    expect(() => fixedWidthRows('A1', schema, { skipLines: 1.5 })).toThrow(
      new FixedWidthError('skip_lines argument must be an int'),
    );
    expect(fixedToCsv('A1\nB2', schema, { skipLines: -1 })).toBe('a,b\nA,1\nB,2\n');
  });

  it('handles CRLF input and skips beyond end of input', () => {
    const schema = 'column,start,length\na,0,1\nb,1,1\n';
    expect(fixedToCsv('A1\r\nB2\r\n', schema)).toBe('a,b\nA,1\nB,2\n');
    expect(fixedToCsv('A1', schema, { skipLines: 2 })).toBe('a,b\n');
  });
});
