import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as XLSX from '@e965/xlsx';
import { describe, expect, it } from 'vitest';

import { in2csv, in2csvStream } from '../../src/api/commands.js';
import { readOdsWorkbook } from '../../src/convert.js';
import { fixturePath, repoRoot, runWithStdin } from '../helpers/run-command.js';

const ODS = fixturePath('spreadsheet.ods');
const ORDERS = [
  'id,name,when,seen,ok,share,price,time',
  '1,Żółć & spółka,2026-03-29,2026-10-25 02:30:00,True,0.125,1234.5,12:30:00',
  '2,"two',
  'lines",2026-01-31,,False,1,-5,1900-01-01 02:05:07',
  '3,two  words,,,,,,',
  '3,two  words,,,,,,',
  '',
].join('\n');

const odsFile = (sheets: Readonly<Record<string, XLSX.WorkSheet>>): Buffer =>
  XLSX.write(
    { SheetNames: Object.keys(sheets), Sheets: sheets },
    { bookType: 'ods', type: 'buffer' },
  ) as Buffer;

describe('OpenDocument spreadsheets', () => {
  it('reads sheets saved by LibreOffice', async () => {
    const workbook = await readOdsWorkbook(ODS, repoRoot);
    expect(workbook.sheets.map(({ name }) => name)).toEqual(['Orders', 'Codes']);
    expect(workbook.sheets[1].rows).toEqual([
      ['a', 'b'],
      ['007', 'NA'],
    ]);
    expect(workbook.sheets[0].rows[1]).toEqual([
      '1',
      'Żółć & spółka',
      '2026-03-29',
      '2026-10-25 02:30:00',
      'True',
      '0.125',
      '1234.5',
      '12:30:00',
    ]);
  });

  it('accepts bytes instead of a path', async () => {
    const stdinBuffer = await readFile(ODS);
    const workbook = await readOdsWorkbook('-', repoRoot, { stdinBuffer });
    expect(workbook.sheets).toHaveLength(2);
  });

  it('rejects files that are not spreadsheets', async () => {
    const message = 'The input is not an OpenDocument spreadsheet (ODS) file.';
    await expect(
      readOdsWorkbook('-', repoRoot, { stdinBuffer: Buffer.from('a,b\n') }),
    ).rejects.toThrow(message);
    const truncated = (await readFile(ODS)).subarray(0, 200);
    await expect(readOdsWorkbook('-', repoRoot, { stdinBuffer: truncated })).rejects.toThrow(
      message,
    );
  });

  it('reads an empty sheet and a table that starts below the first row', async () => {
    const stdinBuffer = odsFile({
      Empty: {},
      Low: XLSX.utils.aoa_to_sheet([[], [null, 'a'], [null, 1]]),
    });
    const workbook = await readOdsWorkbook('-', repoRoot, { stdinBuffer });
    expect(workbook.sheets).toEqual([
      { name: 'Empty', rows: [] },
      {
        name: 'Low',
        rows: [
          ['', ''],
          ['', 'a'],
          ['', '1'],
        ],
      },
    ]);
  });

  it('reads errors, dates before 1900, and midnight times', async () => {
    const cell = (attributes: string, text: string): string =>
      `<table:table-row><table:table-cell ${attributes}><text:p>${text}</text:p></table:table-cell></table:table-row>`;
    const date = (value: string): string =>
      cell(
        `table:style-name="${value.includes('T') ? 'moment' : 'day'}" office:value-type="date" office:date-value="${value}"`,
        value,
      );
    const two = ' number:style="long"/>';
    const day = `<number:year${two}<number:text>-</number:text><number:month${two}<number:text>-</number:text><number:day${two}`;
    const clock = `<number:hours${two}<number:text>:</number:text><number:minutes${two}<number:text>:</number:text><number:seconds${two}`;
    const stdinBuffer = Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<office:document xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:number="urn:oasis:names:tc:opendocument:xmlns:datastyle:1.0" xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0" office:mimetype="application/vnd.oasis.opendocument.spreadsheet">
<office:automatic-styles>
<number:date-style style:name="N1">${day}</number:date-style>
<number:date-style style:name="N2">${day}<number:text> </number:text>${clock}</number:date-style>
<number:time-style style:name="N3">${clock}</number:time-style>
<style:style style:name="day" style:family="table-cell" style:data-style-name="N1"/>
<style:style style:name="moment" style:family="table-cell" style:data-style-name="N2"/>
<style:style style:name="clock" style:family="table-cell" style:data-style-name="N3"/>
</office:automatic-styles>
<office:body><office:spreadsheet><table:table table:name="S">
${cell('table:formula="of:=1/0" office:value-type="string" office:string-value="" calcext:value-type="error"', '#DIV/0!')}
${date('1850-05-31')}${date('1899-12-30')}${date('1899-12-31')}${date('1900-01-01')}${date('1900-03-01')}
${date('1890-01-01T06:30:00')}
${cell('table:style-name="clock" office:value-type="time" office:time-value="PT00H00M00S"', '00:00:00')}
</table:table></office:spreadsheet></office:body></office:document>`);
    const workbook = await readOdsWorkbook('-', repoRoot, { stdinBuffer });
    expect(workbook.sheets[0].rows.flat()).toEqual([
      '#DIV/0!',
      '1850-05-31',
      '1899-12-30',
      '1899-12-31',
      '1900-01-01',
      '1900-03-01',
      '1890-01-01 06:30:00',
      '00:00:00',
    ]);
  });

  it.each([
    ['buffered', in2csv],
    ['streaming', in2csvStream],
  ])('converts a sheet (%s)', async (_path, handler) => {
    const first = await runWithStdin(handler, ['-I', ODS]);
    expect(first).toEqual({ exitCode: 0, stderr: '', stdout: ORDERS });
    const codes = await runWithStdin(handler, ['-I', '--sheet', 'Codes', ODS]);
    expect(codes.stdout).toBe('a,b\n007,NA\n');
    const names = await runWithStdin(handler, ['-n', ODS]);
    expect(names.stdout).toBe('Orders\nCodes\n');
  });

  it('writes every sheet to a file', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-ods-'));
    try {
      const path = join(directory, 'book.ods');
      await copyFile(ODS, path);
      const args = ['--write-sheets', '-', '--use-sheet-names', '--text-columns', 'id,a', path];
      const result = await runWithStdin(in2csv, args);
      expect(result.exitCode).toBe(0);
      expect((await readdir(directory)).sort()).toEqual([
        'book.ods',
        'book_Codes.csv',
        'book_Orders.csv',
      ]);
      expect(await readFile(join(directory, 'book_Codes.csv'), 'utf8')).toBe('a,b\n007,\n');
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
