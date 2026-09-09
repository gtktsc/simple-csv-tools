import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as XLSX from '@e965/xlsx';
import { afterEach, describe, expect, it, vi } from 'vitest';

import * as convert from '@adapters/convert';
import * as dbf from '@adapters/dbf';
import * as xls from '@adapters/xls';
import * as xlsx from '@adapters/xlsx';
import { in2csv, in2csvStream } from '@cli/commands/in2csv';
import { collectCliStreamResult } from '@cli/run';
import * as Json from '@helpers/json-values';

import { VERSION } from '../../src/version.js';
import { fixturePath, runCommand } from '../helpers/run-command.js';

vi.mock('@adapters/convert', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/convert')>();
  return {
    ...actual,
    fixedWidthRows: vi.fn(actual.fixedWidthRows),
    guessFormat: vi.fn(actual.guessFormat),
  };
});

vi.mock('@adapters/dbf', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/dbf')>();
  return { ...actual, readDbfTable: vi.fn(actual.readDbfTable) };
});

vi.mock('@helpers/json-values', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@helpers/json-values')>();
  return { ...actual, parseJson: vi.fn(actual.parseJson) };
});

vi.mock('@adapters/xls', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/xls')>();
  return { ...actual, readXlsWorkbook: vi.fn(actual.readXlsWorkbook) };
});

vi.mock('@adapters/xlsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@adapters/xlsx')>();
  return { ...actual, readXlsxWorkbook: vi.fn(actual.readXlsxWorkbook) };
});

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.mocked(convert.fixedWidthRows).mockClear();
  vi.mocked(convert.guessFormat).mockClear();
  vi.mocked(dbf.readDbfTable).mockClear();
  vi.mocked(Json.parseJson).mockClear();
  vi.mocked(xls.readXlsWorkbook).mockClear();
  vi.mocked(xlsx.readXlsxWorkbook).mockClear();
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('in2csv XLS formatting', () => {
  it('uses a space separator for XLS datetimes with --no-inference', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      {
        '!ref': 'A1:C2',
        A1: { t: 's', v: 'date' },
        B1: { t: 's', v: 'datetime' },
        C1: { t: 's', v: 'literal' },
        A2: { t: 'n', v: 43832, z: 'yyyy-mm-dd' },
        B2: { t: 'n', v: 43832 + (3 * 3600 + 4 * 60 + 5) / 86400, z: 'yyyy-mm-dd hh:mm:ss' },
        C2: { t: 's', v: '2020-01-02T03:04:05' },
      },
      'Dates',
    );
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'dates.xls');
    const contents: unknown = XLSX.write(workbook, { type: 'buffer', bookType: 'xls' });
    if (!Buffer.isBuffer(contents)) {
      throw new TypeError('XLSX.write did not return a buffer');
    }
    await writeFile(path, contents);

    await expect(
      runCommand(in2csv, ['--format', 'xls', '--no-inference', path], {
        cwd: directory,
        env: {},
      }),
    ).resolves.toEqual({
      exitCode: 0,
      stdout: 'date,datetime,literal\n2020-01-02,2020-01-02 03:04:05,2020-01-02T03:04:05\n',
      stderr: '',
    });
  });
});

describe('in2csv argument and format dispatch', () => {
  it('handles version, missing formats, guessed failures, explicit failures, and incompatible options', async () => {
    const cwd = process.cwd();
    const results = await Promise.all([
      runCommand(in2csv, ['--version'], { cwd }),
      runCommand(in2csv, [], { cwd, stdin: '' }),
      runCommand(in2csv, ['-'], { cwd, stdin: '' }),
      runCommand(in2csv, ['input.unknown'], { cwd }),
      runCommand(in2csv, ['--format', 'unknown'], { cwd }),
      runCommand(in2csv, ['--format', 'csv', '--names'], { cwd, stdin: 'a\n' }),
      runCommand(in2csv, ['--format', 'fixed'], { cwd, stdin: '' }),
      runCommand(in2csv, ['--format', 'ndjson', '--key', 'value'], { cwd, stdin: '' }),
    ]);

    expect(results.map((result) => result.exitCode)).toEqual([0, 2, 2, 2, 2, 2, 1, 1]);
    expect(results[0]?.stdout).toBe(`simple-csv-in2csv ${VERSION}\n`);
    expect(results[1]?.stderr).toContain('piped data via STDIN');
    expect(results[3]?.stderr).toContain('Unable to automatically determine');
    expect(results[4]?.stderr).toContain('invalid choice');
  });

  it('fails closed if format guessing returns a future unsupported format', async () => {
    vi.mocked(convert.guessFormat).mockReturnValueOnce('future' as never);

    const result = await runCommand(in2csv, ['records.future'], { cwd: process.cwd() });

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('Unable to automatically determine');
  });

  it('wraps fixed-width errors and preserves unexpected errors', async () => {
    vi.mocked(convert.fixedWidthRows)
      .mockImplementationOnce(() => {
        throw new convert.FixedWidthError('bad schema');
      })
      .mockImplementationOnce(() => {
        throw new TypeError('unexpected decoder failure');
      });
    const argv = ['--format', 'fixed', '--schema', fixturePath('fixed_schema.csv')];

    const first = await runCommand(in2csv, argv, { cwd: process.cwd(), stdin: 'value' });
    const second = await runCommand(in2csv, argv, { cwd: process.cwd(), stdin: 'value' });

    expect(first.stderr).toContain('ValueError: bad schema');
    expect(second.stderr).toContain('unexpected decoder failure');
  });

  it('dispatches DBF with and without inference', async () => {
    vi.mocked(dbf.readDbfTable)
      .mockResolvedValueOnce({ headers: ['value'], rows: [['1']] })
      .mockResolvedValueOnce({ headers: ['value'], rows: [['1']] });

    const raw = await runCommand(in2csv, ['--format', 'dbf', '--no-inference', 'data.dbf'], {
      cwd: process.cwd(),
    });
    const inferred = await runCommand(in2csv, ['--format', 'dbf', 'data.dbf'], {
      cwd: process.cwd(),
    });

    expect(raw.stdout).toBe('value\n1\n');
    expect(inferred.stdout).toBe('value\nTrue\n');
  });

  it('resolves JSON format from --key', async () => {
    const result = await runCommand(in2csv, ['--key', 'records'], {
      cwd: process.cwd(),
      stdin: '{"records":[{"a":1}]}',
    });

    expect(result).toMatchObject({ exitCode: 0, stdout: 'a\nTrue\n' });
  });

  it('runs buffered CSV inference for stdin named by a dash', async () => {
    const result = await runCommand(in2csv, ['--format', 'csv', '-'], {
      cwd: process.cwd(),
      stdin: 'value\n1\n',
    });

    expect(result.stdout).toBe('value\nTrue\n');
  });
});

describe('in2csv JSON dispatch', () => {
  it('converts empty, row-array, scalar-array, string, object, and empty-object inputs', async () => {
    const cwd = process.cwd();
    const [empty, rows, inferredRows, scalars, text, object, sparseObjects, emptyObject] =
      await Promise.all([
        runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '[]' }),
        runCommand(in2csv, ['--format', 'json', '--no-inference'], { cwd, stdin: '[[1],[2,3]]' }),
        runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '[[1],[2]]' }),
        runCommand(in2csv, ['--format', 'json', '--no-inference'], { cwd, stdin: '[1,null,true]' }),
        runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '"ab"' }),
        runCommand(in2csv, ['--format', 'json', '--key', 'data'], {
          cwd,
          stdin: '{"data":{"nested":{"a":1,"text":"x"},"list":[1,2]}}',
        }),
        runCommand(in2csv, ['--format', 'json', '--no-inference'], {
          cwd,
          stdin: '[{"a":1},{"b":2}]',
        }),
        runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '[{}]' }),
      ]);

    expect(empty.stdout).toBe('\n');
    expect(rows.stdout).toBe('0,1\n1,\n2,3\n');
    expect(inferredRows.stdout).toBe('0\n1\n2\n');
    expect(scalars.stdout).toContain('a\n1\n');
    expect(text.stdout).toContain('a\na\nb\n');
    expect(object.stdout).toContain('nested/a,nested/text,list/0,list/1');
    expect(sparseObjects.stdout).toBe('a,b\n1,\n,2\n');
    expect(emptyObject.stderr).toContain('Column names not specified');
    expect(emptyObject.stderr).toContain(
      fileURLToPath(new URL('../../src/cli/commands/in2csv.ts', import.meta.url)),
    );
    expect(emptyObject.stderr).not.toContain('.cache/simple-csv-tools');
  });

  it('preserves every JavaScript cell coercion at the parser boundary', async () => {
    const callable = (): string => 'value';
    vi.mocked(Json.parseJson)
      .mockReturnValueOnce([
        [[null], { nested: true }, 'text', 2, 2n, Symbol.for('symbol'), callable],
      ])
      .mockReturnValueOnce([[Symbol.for('inferred')]]);

    const result = await runCommand(in2csv, ['--format', 'json', '--no-inference'], {
      cwd: process.cwd(),
      stdin: 'ignored',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('0/0,1/nested,2,3,4,5,6');
    expect(result.stdout).toContain(',True,text,2,2');
    expect(result.stdout).toContain('Symbol(symbol)');
    expect(result.stdout).toContain('=>');

    const inferred = await runCommand(in2csv, ['--format', 'json'], {
      cwd: process.cwd(),
      stdin: 'ignored',
    });
    expect(inferred.stdout).toContain('Symbol(inferred)');
  });

  it('formats non-finite numbers and false in inferred and text modes', async () => {
    const values = [[Number.NaN, Infinity, -Infinity, false]];
    vi.mocked(Json.parseJson).mockReturnValueOnce(values).mockReturnValueOnce(values);

    const inferred = await runCommand(in2csv, ['--format', 'json'], {
      cwd: process.cwd(),
      stdin: 'ignored',
    });
    const text = await runCommand(in2csv, ['--format', 'json', '--no-inference'], {
      cwd: process.cwd(),
      stdin: 'ignored',
    });

    expect(inferred.stdout).toContain('NaN,Infinity,-Infinity,False');
    expect(text.stdout).toContain('nan,inf,-inf,False');

    const exactDecimal = await runCommand(in2csv, ['--format', 'json'], {
      cwd: process.cwd(),
      stdin: '[1.23]',
    });
    expect(exactDecimal.stdout).toBe('a\n1.23\n');
  });

  it('uses custom date and datetime formats when ordering JSON inference candidates', async () => {
    const cwd = process.cwd();
    const date = await runCommand(in2csv, ['--format', 'json', '--date-format', '%d/%m/%Y'], {
      cwd,
      stdin: '[{"value":"31/12/2020"}]',
    });
    const datetime = await runCommand(
      in2csv,
      ['--format', 'json', '--datetime-format', '%d/%m/%Y %H:%M:%S'],
      { cwd, stdin: '[{"value":"31/12/2020 03:04:05"}]' },
    );

    expect(date).toEqual({ exitCode: 0, stdout: 'value\n2020-12-31\n', stderr: '' });
    expect(datetime).toEqual({ exitCode: 0, stdout: 'value\n2020-12-31T03:04:05\n', stderr: '' });
  });

  it('formats each Decimal shape and native booleans promoted to numbers', async () => {
    const cwd = process.cwd();
    const decimals = await runCommand(in2csv, ['--format', 'json'], {
      cwd,
      stdin: [
        '[{"negative":-1,"negativeZero":-0,"scientific":12e2,"small":0.001,"integral":1.0e1},',
        '{"negative":2,"negativeZero":2,"scientific":12e2,"small":0.001,"integral":1.0e1}]',
      ].join(''),
    });

    vi.mocked(Json.parseJson).mockReturnValueOnce([
      { value: true },
      { value: false },
      { value: 2 },
    ]);
    const promotedBooleans = await runCommand(in2csv, ['--format', 'json'], {
      cwd,
      stdin: 'ignored',
    });

    expect(decimals).toEqual({
      exitCode: 0,
      stdout: [
        'negative,negativeZero,scientific,small,integral',
        '-1,0,1.2E+3,0.001,10',
        '2,2,1.2E+3,0.001,10',
        '',
      ].join('\n'),
      stderr: '',
    });
    expect(promotedBooleans).toEqual({ exitCode: 0, stdout: 'value\n1\n0\n2\n', stderr: '' });
  });

  it('formats branded boolean numbers, exponent signs, and explicit undefined cells', async () => {
    const cwd = process.cwd();
    const booleans = await runCommand(in2csv, ['--format', 'json'], {
      cwd,
      stdin: '[0,1]',
    });
    expect(booleans.stdout).toBe('a\nFalse\nTrue\n');

    const exponents = await runCommand(in2csv, ['--format', 'json'], {
      cwd,
      stdin: '[1e20,1e-7]',
    });
    expect(exponents.stdout).toContain('1E+20');
    expect(exponents.stdout).toContain('1E-7');

    vi.mocked(Json.parseJson).mockReturnValueOnce([[undefined]]);
    const sparse = await runCommand(in2csv, ['--format', 'json', '--no-inference'], {
      cwd,
      stdin: 'ignored',
    });
    expect(sparse.exitCode).toBe(0);
  });

  it('reports stable type names for branded and native scalar values', async () => {
    const cwd = process.cwd();
    const brandedInteger = await runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '1' });
    const brandedFloat = await runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '1.5' });

    vi.mocked(Json.parseJson)
      .mockReturnValueOnce(1)
      .mockReturnValueOnce(1.5)
      .mockReturnValueOnce(Symbol('x'));
    const nativeInteger = await runCommand(in2csv, ['--format', 'json'], { cwd, stdin: 'ignored' });
    const nativeFloat = await runCommand(in2csv, ['--format', 'json'], { cwd, stdin: 'ignored' });
    const keyedSymbol = await runCommand(in2csv, ['--format', 'json', '--key', 'value'], {
      cwd,
      stdin: 'ignored',
    });

    expect(brandedInteger.stderr).toContain("'int' object is not iterable");
    expect(brandedFloat.stderr).toContain("'float' object is not iterable");
    expect(nativeInteger.stderr).toContain("'int' object is not iterable");
    expect(nativeFloat.stderr).toContain("'float' object is not iterable");
    expect(keyedSymbol.stderr).toContain("'symbol' object is not iterable");
  });

  it('reports top-level records, nulls, and booleans with stable errors', async () => {
    const cwd = process.cwd();
    const [record, nullValue, booleanValue] = await Promise.all([
      runCommand(in2csv, ['--format', 'json'], { cwd, stdin: '{"a":1}' }),
      runCommand(in2csv, ['--format', 'json'], { cwd, stdin: 'null' }),
      runCommand(in2csv, ['--format', 'json'], { cwd, stdin: 'false' }),
    ]);

    expect(record.stderr).toContain('top-level dictionary element');
    expect(nullValue.stderr).toContain("'NoneType' object is not iterable");
    expect(booleanValue.stderr).toContain("'bool' object is not iterable");
  });

  it('handles JSON key errors, array keys, NDJSON tails, and scalar NDJSON', async () => {
    const cwd = process.cwd();
    const [missing, arrayKey, objects, scalars] = await Promise.all([
      runCommand(in2csv, ['--format', 'json', '--key', 'missing'], { cwd, stdin: '{"a":1}' }),
      runCommand(in2csv, ['--format', 'json', '--key', 'ignored', '--no-inference'], {
        cwd,
        stdin: '[[1,2]]',
      }),
      runCommand(in2csv, ['--format', 'ndjson', '--no-inference'], {
        cwd,
        stdin: '{"a":1}\n{"a":2}',
      }),
      runCommand(in2csv, ['--format', 'ndjson', '--no-inference'], { cwd, stdin: '1\n2\n' }),
    ]);

    expect(missing.exitCode).toBe(1);
    expect(missing.stderr).toContain("KeyError: 'missing'");
    expect(arrayKey.stdout).toBe('0,1\n1,2\n');
    expect(objects.stdout).toBe('a\n1\n2\n');
    expect(scalars.stdout).toBe('a\n1\n2\n');
  });

  it('dispatches GeoJSON', async () => {
    const result = await runCommand(in2csv, ['--format', 'geojson'], {
      cwd: process.cwd(),
      stdin: '{"type":"FeatureCollection","features":[]}',
    });

    expect(result).toEqual({
      exitCode: 0,
      stdout: 'id,geojson,type,longitude,latitude\n',
      stderr: '',
    });
  });
});

describe('in2csv streaming edge cases', () => {
  it('returns buffered errors with empty stdout', async () => {
    const result = await collectCliStreamResult(
      in2csvStream(['--format', 'fixed'], {
        cwd: process.cwd(),
        env: {},
        stdin: '',
      }),
    );

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('schema must not be null');
  });

  it('streams empty inputs with provided or generated headers', async () => {
    const context = { cwd: process.cwd(), env: {}, stdin: '' };
    const [headers, generated] = await Promise.all([
      collectCliStreamResult(
        in2csvStream(['--format', 'csv', '--no-inference', '-y', '0'], context),
      ),
      collectCliStreamResult(
        in2csvStream(
          [
            '--format',
            'csv',
            '--no-inference',
            '-y',
            '0',
            '--no-header-row',
            '--linenumbers',
            '--add-bom',
          ],
          context,
        ),
      ),
    ]);

    expect(headers.stdout).toBe('\n');
    expect(headers.stderr).toBe('');
    expect(generated.stdout).toBe('\uFEFFline_number\n');
  });

  it('streams files, honors --, and accepts explicit UTF-8 encodings', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-stream-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'data.csv');
    await writeFile(path, 'a,b\n1,2\n');

    const [fileResult, dashResult, encoded] = await Promise.all([
      collectCliStreamResult(
        in2csvStream(['--format', 'csv', '--no-inference', '-y', '0', path], {
          cwd: directory,
          env: {},
        }),
      ),
      collectCliStreamResult(
        in2csvStream(['--format', 'csv', '--no-inference', '-y', '0', '--', '-'], {
          cwd: directory,
          env: {},
          stdin: 'a\n1\n',
        }),
      ),
      collectCliStreamResult(
        in2csvStream(['--format', 'csv', '--no-inference', '-y', '0', '--encoding', 'UTF8'], {
          cwd: directory,
          env: {},
          stdin: 'a\n1\n',
        }),
      ),
    ]);

    expect(fileResult.stdout).toBe('a,b\n1,2\n');
    expect(dashResult.stdout).toBe('a\n1\n');
    expect(encoded.stdout).toBe('a\n1\n');
  });

  it('emits streaming header warnings', async () => {
    const result = await collectCliStreamResult(
      in2csvStream(['--format', 'csv', '--no-inference', '-y', '0'], {
        cwd: process.cwd(),
        env: {},
        stdin: ',b\n1,2\n',
      }),
    );

    expect(result.stdout).toBe('a,b\n1,2\n');
    expect(result.stderr).toContain('UnnamedColumnWarning');
  });

  it('rejects rows wider than streaming headers', async () => {
    const result = in2csvStream(['--format', 'csv', '--no-inference', '-y', '0'], {
      cwd: process.cwd(),
      env: {},
      stdin: 'a\n1,2\n',
    });

    await expect(collectCliStreamResult(result)).rejects.toThrow(
      'ValueError: Row 0 has 2 values, but Table only has 1 columns.',
    );
  });

  it('buffers stream-unsafe encodings', async () => {
    const result = await collectCliStreamResult(
      in2csvStream(['--format', 'csv', '--no-inference', '-y', '0', '--encoding', 'latin1'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'a\n1\n',
      }),
    );

    expect(result).toMatchObject({ exitCode: 0, stdout: 'a\n1\n' });
  });
});

describe('in2csv workbook dispatch', () => {
  it('lists empty XLSX workbooks and rejects selecting from them', async () => {
    vi.mocked(xlsx.readXlsxWorkbook)
      .mockResolvedValueOnce({ sheets: [] })
      .mockResolvedValueOnce({ sheets: [] });

    const names = await runCommand(
      in2csv,
      ['--format', 'xlsx', '--names', '--add-bom', 'book.xlsx'],
      {
        cwd: process.cwd(),
      },
    );
    const selected = await runCommand(in2csv, ['--format', 'xlsx', 'book.xlsx'], {
      cwd: process.cwd(),
    });

    expect(names).toEqual({ exitCode: 0, stdout: '\uFEFF', stderr: '' });
    expect(selected.stderr).toContain('XLSX workbook contains no sheets');
  });

  it('falls back from an invalid active index and reports XLSX extensions', async () => {
    vi.mocked(xlsx.readXlsxWorkbook).mockResolvedValueOnce({
      activeSheetIndex: 9,
      unsupportedExtension: true,
      sheets: [{ name: 'First', rows: [['value'], ['1']] }],
    });

    const result = await runCommand(in2csv, ['--format', 'xlsx', '--no-inference', 'book.xlsx'], {
      cwd: process.cwd(),
    });

    expect(result.stdout).toBe('value\n1\n');
    expect(result.stderr).toContain('Unknown extension is not supported');
    expect(result.stderr).toContain(
      fileURLToPath(new URL('../../src/cli/commands/in2csv.ts', import.meta.url)),
    );
    expect(result.stderr).not.toContain('.cache/simple-csv-tools');
  });

  it('reports missing named and indexed workbook sheets', async () => {
    const workbook = { sheets: [{ name: 'First', rows: [['value']] }] };
    vi.mocked(xlsx.readXlsxWorkbook)
      .mockResolvedValueOnce(workbook)
      .mockResolvedValueOnce(workbook);

    const named = await runCommand(
      in2csv,
      ['--format', 'xlsx', '--sheet', 'Missing', 'book.xlsx'],
      {
        cwd: process.cwd(),
      },
    );
    const indexed = await runCommand(
      in2csv,
      ['--format', 'xlsx', '--write-sheets', '9', 'book.xlsx'],
      {
        cwd: process.cwd(),
      },
    );

    expect(named.stderr).toContain('Worksheet Missing does not exist');
    expect(indexed.stderr).toContain('Sheet 9 not found');
  });

  it('writes XLSX sheets selected by index and name without an input extension', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-xlsx-'));
    temporaryDirectories.push(directory);
    vi.mocked(xlsx.readXlsxWorkbook).mockResolvedValueOnce({
      sheets: [
        { name: 'First', rows: [['a'], ['1']] },
        { name: 'Second', rows: [['b'], ['2']] },
      ],
    });

    const result = await runCommand(
      in2csv,
      ['--format', 'xlsx', '--no-inference', '--write-sheets', '1,First', 'book'],
      { cwd: directory },
    );

    expect(result.exitCode).toBe(0);
    await expect(
      Promise.all([
        readFile(join(directory, 'book_0.csv'), 'utf8'),
        readFile(join(directory, 'book_1.csv'), 'utf8'),
      ]),
    ).resolves.toEqual(['b\n2\n', 'a\n1\n']);
  });

  it('writes every headerless XLSX sheet by name beside an absolute input path', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-xlsx-named-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'book.xlsx');
    vi.mocked(xlsx.readXlsxWorkbook).mockResolvedValueOnce({
      sheets: [
        { name: 'First', rows: [['1', '2'], ['3']] },
        { name: 'Second', rows: [['4']] },
      ],
    });

    const result = await runCommand(
      in2csv,
      [
        '--format',
        'xlsx',
        '--no-inference',
        '--no-header-row',
        '--write-sheets',
        '-',
        '--use-sheet-names',
        path,
      ],
      { cwd: directory },
    );

    expect(result.stdout).toBe('a,b\n1,2\n3,\n');
    await expect(
      Promise.all([
        readFile(join(directory, 'book_First.csv'), 'utf8'),
        readFile(join(directory, 'book_Second.csv'), 'utf8'),
      ]),
    ).resolves.toEqual(['a,b\n1,2\n3,\n', 'a\n4\n']);
  });

  it.each(['xls', 'xlsx'] as const)(
    'lists but refuses unsafe %s sheet filenames before writing',
    async (format) => {
      const directory = await mkdtemp(join(tmpdir(), `simple-csv-tools-in2csv-${format}-unsafe-`));
      temporaryDirectories.push(directory);
      const cwd = join(directory, 'work');
      await mkdir(join(cwd, 'book_'), { recursive: true });
      const sheets = [
        { name: 'Safe', rows: [['value'], ['1']] },
        { name: '/../../escaped', rows: [['value'], ['2']] },
      ];
      if (format === 'xls') {
        const workbook = { sheets, tableWarnings: '', namesWarnings: '' };
        vi.mocked(xls.readXlsWorkbook)
          .mockResolvedValueOnce(workbook)
          .mockResolvedValueOnce(workbook);
      } else {
        const workbook = { sheets };
        vi.mocked(xlsx.readXlsxWorkbook)
          .mockResolvedValueOnce(workbook)
          .mockResolvedValueOnce(workbook);
      }

      const names = await runCommand(in2csv, ['--format', format, '--names', `book.${format}`], {
        cwd,
      });
      const result = await runCommand(
        in2csv,
        [
          '--format',
          format,
          '--no-inference',
          '--write-sheets',
          '-',
          '--use-sheet-names',
          `book.${format}`,
        ],
        { cwd },
      );

      expect(names.stdout).toBe('Safe\n/../../escaped\n');
      expect(result.stderr).toContain('ValueError: Invalid character / found in sheet title');
      await expect(readFile(join(cwd, 'book_Safe.csv'), 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(readFile(join(directory, 'escaped.csv'), 'utf8')).rejects.toMatchObject({
        code: 'ENOENT',
      });
    },
  );

  it.each(['', '.', '..'])('rejects unsafe XLSX sheet filename %j before writing', async (name) => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-xlsx-name-'));
    temporaryDirectories.push(directory);
    vi.mocked(xlsx.readXlsxWorkbook).mockResolvedValueOnce({
      sheets: [{ name, rows: [['value'], ['1']] }],
    });

    const result = await runCommand(
      in2csv,
      [
        '--format',
        'xlsx',
        '--no-inference',
        '--write-sheets',
        '-',
        '--use-sheet-names',
        'book.xlsx',
      ],
      { cwd: directory },
    );

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/Title must have at least one character|Invalid path segment/u);
  });

  it('emits XLS names, BOM, write warnings, and stdin side files', async () => {
    const workbook = {
      sheets: [
        {
          name: 'First',
          rows: [['datetime'], ['2020-01-02T03:04:05']],
          datetimeCells: [[false], [true]],
        },
        { name: 'Second', rows: [['value'], ['2']] },
      ],
      tableWarnings: 'table warning\n',
      namesWarnings: 'names warning\n',
    };
    vi.mocked(xls.readXlsWorkbook).mockResolvedValueOnce(workbook).mockResolvedValueOnce(workbook);
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-xls-'));
    temporaryDirectories.push(directory);

    const names = await runCommand(
      in2csv,
      ['--format', 'xls', '--names', '--add-bom', 'book.xls'],
      {
        cwd: directory,
      },
    );
    const written = await runCommand(
      in2csv,
      ['--format', 'xls', '--no-inference', '--write-sheets', '-', '-'],
      { cwd: directory, stdinBuffer: Buffer.from('ignored') },
    );

    expect(names.stdout).toBe('\uFEFFnames warning\nFirst\nSecond\n');
    expect(written.stdout).toContain('table warning\ndatetime\n2020-01-02 03:04:05\n');
    expect(written.stdout).toContain('names warning\ntable warning\n');
    await expect(readFile(join(directory, 'stdin_0.csv'), 'utf8')).resolves.toBe(
      'datetime\n2020-01-02 03:04:05\n',
    );
  });

  it('formats headerless XLS rows and writes named sheets without names warnings', async () => {
    const workbook = {
      sheets: [{ name: 'Data', rows: [['1', '2'], ['3']] }],
      tableWarnings: 'table warning\n',
      namesWarnings: 'names warning\n',
    };
    vi.mocked(xls.readXlsWorkbook).mockResolvedValueOnce(workbook);
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-in2csv-xls-named-'));
    temporaryDirectories.push(directory);

    const result = await runCommand(
      in2csv,
      [
        '--format',
        'xls',
        '--no-header-row',
        '--write-sheets',
        'Data',
        '--use-sheet-names',
        'book.xls',
      ],
      { cwd: directory },
    );

    expect(result.stdout).toContain('a,b\n1,2\n3,\n');
    expect(result.stdout.endsWith('table warning\n')).toBe(true);
    expect(result.stdout).not.toContain('names warning');
  });
});
