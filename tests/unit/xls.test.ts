import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as XLSX from '@e965/xlsx';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { readXlsWorkbook } from '@adapters/xls';

vi.mock('@e965/xlsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@e965/xlsx')>();
  return { ...actual, read: vi.fn(actual.read) };
});

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.mocked(XLSX.read).mockClear();
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('OLE XLS adapter', () => {
  it('reads sheets, Unicode, dates, booleans, numbers, and formula results', async () => {
    const workbook = XLSX.utils.book_new();
    const data = XLSX.utils.aoa_to_sheet(
      [
        ['name', 'amount', 'date', 'enabled', 'formula'],
        ['Σ', 2, new Date(2020, 0, 2), true, 3],
      ],
      { cellDates: true },
    );
    const dateCell = data.C2 as XLSX.CellObject | undefined;
    const formulaCell = data.E2 as XLSX.CellObject | undefined;
    if (dateCell) dateCell.z = 'yyyy-mm-dd';
    if (formulaCell) formulaCell.f = '1+2';
    XLSX.utils.book_append_sheet(workbook, data, 'Data');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['other'], ['ʤ']]), 'Unicode');

    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-xls-'));
    temporaryDirectories.push(directory);
    const path = join(directory, 'book.xls');
    const workbookBuffer: unknown = XLSX.write(workbook, {
      type: 'buffer',
      bookType: 'xls',
      cellDates: true,
    });
    if (!Buffer.isBuffer(workbookBuffer)) {
      throw new TypeError('XLSX.write did not return a buffer');
    }
    await writeFile(path, workbookBuffer);

    await expect(readXlsWorkbook(path, directory)).resolves.toMatchObject({
      sheets: [
        {
          name: 'Data',
          rows: [
            ['name', 'amount', 'date', 'enabled', 'formula'],
            ['Σ', '2.0', '2020-01-02', 'True', '3.0'],
          ],
        },
        { name: 'Unicode', rows: [['other'], ['ʤ']] },
      ],
      tableWarnings: '',
      namesWarnings: '',
    });
  });

  it('keeps XLS default selection on the first sheet', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['first'], ['A']]), 'First');
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['second'], ['B']]), 'Second');
    workbook.Workbook = { Views: [{ activeTab: 1 } as unknown as XLSX.WBView] };

    const path = await writeOleWorkbook(workbook);

    await expect(readXlsWorkbook(path, temporaryDirectories.at(-1) ?? '')).resolves.toMatchObject({
      activeSheetIndex: undefined,
      sheets: [
        { name: 'First', rows: [['first'], ['A']] },
        { name: 'Second', rows: [['second'], ['B']] },
      ],
    });
  });

  it('preserves leading blank rows and columns', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      {
        '!ref': 'C3:C3',
        C3: { t: 's', v: 'value' },
      },
      'Sparse',
    );

    const path = await writeOleWorkbook(workbook);

    await expect(readXlsWorkbook(path, temporaryDirectories.at(-1) ?? '')).resolves.toMatchObject({
      sheets: [
        {
          name: 'Sparse',
          rows: [
            ['', '', ''],
            ['', '', ''],
            ['', '', 'value'],
          ],
        },
      ],
    });
  });

  it('normalizes styled date serials like xlrd', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      {
        '!ref': 'A1:E2',
        A1: { t: 's', v: 'date' },
        B1: { t: 's', v: 'datetime' },
        C1: { t: 's', v: 'time serial' },
        D1: { t: 's', v: 'negative serial' },
        E1: { t: 's', v: 'literal' },
        A2: { t: 'n', v: 43832, z: 'yyyy-mm-dd' },
        B2: { t: 'n', v: 43832 + (3 * 3600 + 4 * 60 + 5) / 86400, z: 'yyyy-mm-dd hh:mm:ss' },
        C2: { t: 'n', v: 0.5, z: 'hh:mm:ss' },
        D2: { t: 'n', v: -0.25, z: 'yyyy-mm-dd hh:mm:ss' },
        E2: { t: 's', v: '2020-01-02T03:04:05' },
      },
      'Dates',
    );

    const path = await writeOleWorkbook(workbook);

    await expect(readXlsWorkbook(path, temporaryDirectories.at(-1) ?? '')).resolves.toMatchObject({
      sheets: [
        {
          name: 'Dates',
          rows: [
            ['date', 'datetime', 'time serial', 'negative serial', 'literal'],
            [
              '2020-01-02',
              '2020-01-02T03:04:05',
              '1899-12-31T12:00:00',
              '1899-12-30T18:00:00',
              '2020-01-02T03:04:05',
            ],
          ],
          datetimeCells: [
            [false, false, false, false, false],
            [false, true, true, true, false],
          ],
        },
      ],
    });
  });

  it('normalizes every cell shape returned by the XLS parser', async () => {
    vi.mocked(XLSX.read).mockReturnValueOnce({
      SheetNames: ['Types', 'Empty', 'Missing'],
      Sheets: {
        Types: {
          '!ref': 'A1:J1',
          A1: { t: 'b', v: false },
          B1: { t: 'n', v: 1.25 },
          C1: { t: 'd', v: new Date('2020-01-02T03:04:05Z'), z: 'yyyy-mm-dd hh:mm:ss' },
          D1: { t: 'd', v: '2020-01-02T00:00:00Z' },
          E1: { t: 'd', v: 'not-a-date' },
          F1: { t: 's', v: null },
          G1: { t: 's', v: undefined },
          H1: { t: 's', v: 'text' },
          I1: { t: 'n', v: 1, z: 'yyyy-mm-dd' },
          J1: { t: 'n', v: 0, z: 'yyyy-mm-dd' },
        },
        Empty: {},
      },
      Workbook: {
        Views: [{ activeTab: 1 }],
        WBProps: { date1904: true },
      },
    } as unknown as XLSX.WorkBook);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: oleMagic() }),
    ).resolves.toEqual({
      activeSheetIndex: undefined,
      sheets: [
        {
          name: 'Types',
          rows: [
            [
              'False',
              '1.25',
              '2020-01-02T03:04:05',
              '2020-01-02',
              'not-a-date',
              '',
              '',
              'text',
              '1904-01-02',
              '',
            ],
          ],
          datetimeCells: [[false, false, true, false, false, false, false, false, false, false]],
        },
        { name: 'Empty', rows: [] },
        { name: 'Missing', rows: [] },
      ],
      tableWarnings: '',
      namesWarnings: '',
    });
  });

  it('accepts numeric, named, and unknown XLS encoding overrides', async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['value']]), 'Data');
    const path = await writeOleWorkbook(workbook);

    for (const encoding of [
      '1252',
      'cp1252',
      'windows-1252',
      'UTF_8',
      'latin-1',
      'unknown',
    ] as const) {
      await expect(
        readXlsWorkbook(path, temporaryDirectories.at(-1) ?? '', encoding),
      ).resolves.toMatchObject({
        sheets: [{ rows: [['value']] }],
      });
    }
  });
});

describe('invalid XLS input', () => {
  it('rejects empty input', async () => {
    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: Buffer.alloc(0) }),
    ).rejects.toThrow(
      'XLRDError: Unsupported format, or corrupt file: Expected BOF record; met end of file',
    );
  });

  it('formats invalid BOF bytes deterministically', async () => {
    const input = Buffer.from([0x5c, 0x27, 0x0a, 0x0d, 0x09, 0x41, 0x1f, 0xff]);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: input }),
    ).rejects.toThrow("Expected BOF record; found b'\\\\\\'\\n\\r\\tA\\x1f\\xff'");
  });

  it.each([
    Buffer.from([0x09, 0x00, 0x03, 0x00, 0x00, 0x00, 0x10, 0x00]),
    Buffer.from([0x09, 0x00, 0x08, 0x00, 0x00, 0x00, 0x10, 0x00]),
  ])('rejects an incomplete BIFF2 BOF record', async (input) => {
    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: input }),
    ).rejects.toThrow('Incomplete BOF record[2]; met end of file');
  });

  it('rejects a BIFF2 stream with the wrong type', async () => {
    const bof = Buffer.alloc(4);
    bof.writeUInt16LE(0x0005, 2);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, {
        stdinBuffer: biff2Record(0x0009, bof),
      }),
    ).rejects.toThrow('strm=0x0005');
  });

  it('wraps parser errors and non-Error throws', async () => {
    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: oleMagic() }),
    ).rejects.toThrow(/^XLRDError:/);

    vi.mocked(XLSX.read).mockImplementationOnce(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- Third-party code can throw non-Error values.
      throw 'broken parser';
    });
    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: oleMagic() }),
    ).rejects.toThrow('XLRDError: broken parser');
  });
});

describe('raw BIFF2 XLS adapter', () => {
  it('uses an encoding override for label records', async () => {
    const workbook = biff2Workbook([
      biff2Label(0, 0, Buffer.from('header')),
      biff2Label(1, 0, Buffer.from([0x80])),
    ]);

    await expect(
      readXlsWorkbook('-', process.cwd(), 'cp1252', { stdinBuffer: workbook }),
    ).resolves.toMatchObject({
      sheets: [{ rows: [['header'], ['€']] }],
    });
  });

  it("accepts xlrd's mac_latin2 encoding override alias", async () => {
    const workbook = biff2Workbook([biff2Label(0, 0, Buffer.from([0x80]))]);

    await expect(
      readXlsWorkbook('-', process.cwd(), 'mac_latin2', { stdinBuffer: workbook }),
    ).resolves.toMatchObject({
      sheets: [{ rows: [['Ä']] }],
    });
  });

  it('uses a CODEPAGE record for label records', async () => {
    const codepage = Buffer.alloc(2);
    codepage.writeUInt16LE(1252);
    const workbook = biff2Workbook([
      biff2Record(0x0042, codepage),
      biff2Label(0, 0, Buffer.from('header')),
      biff2Label(1, 0, Buffer.from([0x80])),
    ]);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: workbook }),
    ).resolves.toMatchObject({
      sheets: [{ rows: [['header'], ['€']] }],
    });
  });

  it('reads numeric, boolean, error, ignored, and sparse records', async () => {
    const workbook = biff2Workbook([
      biff2Record(0x7777, Buffer.from([1, 2, 3])),
      biff2Integer(0, 0, 7),
      biff2Number(0, 1, 2),
      biff2Number(0, 2, 2.5),
      biff2BoolError(1, 0, 1, false),
      biff2BoolError(1, 1, 0, false),
      biff2BoolError(1, 2, 42, true),
      biff2Label(3, 3, Buffer.from('tail')),
    ]);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: workbook }),
    ).resolves.toMatchObject({
      sheets: [
        {
          rows: [
            ['7.0', '2.0', '2.5', ''],
            ['True', 'False', '42', ''],
            ['', '', '', ''],
            ['', '', '', 'tail'],
          ],
        },
      ],
    });
  });

  it('returns empty rows and warnings without data or a codepage', async () => {
    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, {
        stdinBuffer: biff2Workbook([]),
      }),
    ).resolves.toEqual({
      sheets: [{ name: 'Sheet 1', rows: [] }],
      tableWarnings:
        "*** WARNING: on_demand is not supported for this Excel version.\n*** Setting on_demand to False.\n*** No CODEPAGE record, no encoding_override: will use 'iso-8859-1'\n",
      namesWarnings: "*** No CODEPAGE record, no encoding_override: will use 'iso-8859-1'\n",
    });
  });

  it("supports xlrd's legacy and inferred codepage mappings", async () => {
    for (const { codepage, expected } of [
      { codepage: 32769, expected: '€' },
      { codepage: 1252, expected: '€' },
      { codepage: 10029, expected: 'Ä' },
    ] as const) {
      const codepageRecord = Buffer.alloc(2);
      codepageRecord.writeUInt16LE(codepage);
      const workbook = biff2Workbook([
        biff2Record(0x0042, codepageRecord),
        biff2Label(0, 0, Buffer.from([0x80])),
      ]);
      await expect(
        readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: workbook }),
      ).resolves.toMatchObject({
        sheets: [{ rows: [[expected]] }],
      });
    }
  });

  it.each([299, 2000])('rejects unknown xlrd codepage %s', async (codepage) => {
    const codepageRecord = Buffer.alloc(2);
    codepageRecord.writeUInt16LE(codepage);
    const workbook = biff2Workbook([
      biff2Record(0x0042, codepageRecord),
      biff2Label(0, 0, Buffer.from('value')),
    ]);

    await expect(
      readXlsWorkbook('-', process.cwd(), undefined, { stdinBuffer: workbook }),
    ).rejects.toThrow(`Encoding not recognized: 'unknown_codepage_${codepage}'`);
  });
});

const writeOleWorkbook = async (workbook: XLSX.WorkBook): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-xls-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'book.xls');
  const workbookBuffer: unknown = XLSX.write(workbook, {
    type: 'buffer',
    bookType: 'xls',
    cellDates: true,
  });
  if (!Buffer.isBuffer(workbookBuffer)) {
    throw new TypeError('XLSX.write did not return a buffer');
  }
  await writeFile(path, workbookBuffer);
  return path;
};

const biff2Workbook = (records: readonly Buffer[]): Buffer => {
  const bof = Buffer.alloc(4);
  bof.writeUInt16LE(0, 0);
  bof.writeUInt16LE(0x0010, 2);
  return Buffer.concat([biff2Record(0x0009, bof), ...records, biff2Record(0x000a)]);
};

const biff2Record = (opcode: number, data = Buffer.alloc(0)): Buffer => {
  const header = Buffer.alloc(4);
  header.writeUInt16LE(opcode, 0);
  header.writeUInt16LE(data.length, 2);
  return Buffer.concat([header, data]);
};

const biff2Label = (row: number, column: number, value: Buffer): Buffer => {
  const data = Buffer.alloc(8 + value.length);
  data.writeUInt16LE(row, 0);
  data.writeUInt16LE(column, 2);
  data.writeUInt8(value.length, 7);
  value.copy(data, 8);
  return biff2Record(0x0004, data);
};

const biff2Integer = (row: number, column: number, value: number): Buffer => {
  const data = biff2CellRecord(row, column, 9);
  data.writeUInt16LE(value, 7);
  return biff2Record(0x0002, data);
};

const biff2Number = (row: number, column: number, value: number): Buffer => {
  const data = biff2CellRecord(row, column, 15);
  data.writeDoubleLE(value, 7);
  return biff2Record(0x0003, data);
};

const biff2BoolError = (row: number, column: number, value: number, isError: boolean): Buffer => {
  const data = biff2CellRecord(row, column, 9);
  data.writeUInt8(value, 7);
  data.writeUInt8(isError ? 1 : 0, 8);
  return biff2Record(0x0005, data);
};

const biff2CellRecord = (
  row: number,
  column: number,
  length: number,
): ReturnType<typeof Buffer.alloc> => {
  const data = Buffer.alloc(length);
  data.writeUInt16LE(row, 0);
  data.writeUInt16LE(column, 2);
  return data;
};

const oleMagic = (): Buffer => {
  return Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
};
