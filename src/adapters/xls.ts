import * as XLSX from '@e965/xlsx';

import { type ReadInputOptions, readRawInputBuffer } from '@adapters/io';
import { parseBiff2Workbook } from '@adapters/xls/biff2';
import type { ParsedXlsWorkbook, XlsSheet, XlsWorkbook } from '@adapters/xls/types';

export type { ParsedXlsWorkbook, XlsSheet, XlsWorkbook } from '@adapters/xls/types';

/**
 * Reads legacy BIFF/OLE Excel bytes into CSV-compatible worksheet matrices.
 *
 * Empty and corrupt workbooks retain xlrd-style diagnostics; BIFF2 sources use
 * the dedicated parser to preserve encoding warnings.
 *
 * @param {string | undefined} file - Filename, dash, or missing stdin selector.
 * @param {string} cwd - Working directory used to resolve a relative path.
 * @param {string} encodingOverride - Optional legacy workbook codepage override.
 * @param {Pick<ReadInputOptions, 'stdin' | 'stdinBuffer' | 'readStdin' | 'readStdinBuffer'>} options - Injectable stdin sources.
 * @returns {Promise<XlsWorkbook>} Parsed sheets, active-sheet metadata, and warnings.
 * @throws {Error} When input is unreadable or workbook bytes are invalid.
 */
export const readXlsWorkbook = async (
  file: string | undefined,
  cwd: string,
  encodingOverride?: string,
  options: Pick<ReadInputOptions, 'stdin' | 'stdinBuffer' | 'readStdin' | 'readStdinBuffer'> = {},
): Promise<XlsWorkbook> => {
  const buffer = await readRawInputBuffer(file, { cwd, ...options });
  if (buffer.length === 0) {
    throw new Error(
      'XLRDError: Unsupported format, or corrupt file: Expected BOF record; met end of file',
    );
  }

  const workbook = isOleWorkbook(buffer)
    ? parseOleWorkbook(buffer, encodingOverride)
    : parseBiff2Workbook(buffer, encodingOverride);
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- version 1.0 returned these fields
  return { ...workbook, tableWarnings: workbook.warnings, namesWarnings: '' };
};

const isOleWorkbook = (buffer: Buffer): boolean => {
  return buffer
    .subarray(0, 8)
    .equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]));
};

const parseOleWorkbook = (buffer: Buffer, encodingOverride?: string): ParsedXlsWorkbook => {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: false,
      cellFormula: true,
      cellNF: true,
      cellText: true,
      codepage: excelCodepage(encodingOverride),
    });
  } catch (error) {
    throw new Error(`XLRDError: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }

  return {
    // `typed-excel` always selects sheet 0 for XLS. XLSX uses the workbook's active sheet.
    activeSheetIndex: undefined,
    sheets: workbook.SheetNames.map((name) =>
      xlsSheet(name, workbook.Sheets[name], Boolean(workbook.Workbook?.WBProps?.date1904)),
    ),
    warnings: '',
  };
};

const excelCodepage = (encoding: string | undefined): number | undefined => {
  if (!encoding) {
    return undefined;
  }
  const normalized = encoding.toLowerCase().replaceAll('_', '-');
  const numeric = /^(?:cp|windows-)?(\d+)$/.exec(normalized)?.[1];
  if (numeric) {
    return Number(numeric);
  }
  return {
    ascii: 20127,
    'iso-8859-1': 28591,
    'latin-1': 28591,
    latin1: 28591,
    'utf-8': 65001,
    utf8: 65001,
  }[normalized];
};

const xlsSheet = (name: string, sheet: XLSX.WorkSheet | undefined, date1904: boolean): XlsSheet => {
  if (!sheet?.['!ref']) {
    return { name, rows: [] };
  }
  const range = XLSX.utils.decode_range(sheet['!ref']);
  const rows: string[][] = [];
  const datetimeCells: boolean[][] = [];
  while (rows.length < range.s.r) {
    rows.push(Array.from({ length: range.e.c + 1 }, () => ''));
    datetimeCells.push(Array.from({ length: range.e.c + 1 }, () => false));
  }
  for (let row = range.s.r; row <= range.e.r; row += 1) {
    const values: string[] = [];
    const datetimeRow: boolean[] = [];
    for (let column = 0; column <= range.e.c; column += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: column })] as
        XLSX.CellObject | undefined;
      const value = xlsCellText(cell, date1904);
      values.push(value.text);
      datetimeRow.push(value.datetime);
    }
    rows.push(values);
    datetimeCells.push(datetimeRow);
  }
  return datetimeCells.some((row) => row.some(Boolean))
    ? { name, rows, datetimeCells }
    : { name, rows };
};

type XlsCellText = {
  text: string;
  datetime: boolean;
};

const xlsCellText = (cell: XLSX.CellObject | undefined, date1904: boolean): XlsCellText => {
  if (!cell || cell.v === undefined || cell.v === null) {
    return { text: '', datetime: false };
  }
  if (cell.t === 'b') {
    return { text: cell.v ? 'True' : 'False', datetime: false };
  }
  if (cell.t === 'n') {
    const value = Number(cell.v);
    if (typeof cell.z === 'string' && isExcelDateFormat(cell.z)) {
      const text = excelSerialDateText(value, date1904, cell.z);
      return { text, datetime: text.includes('T') };
    }
    return { text: Number.isInteger(value) ? `${value}.0` : String(value), datetime: false };
  }
  if (cell.t === 'd') {
    const text = excelDateText(cell.v, typeof cell.z === 'string' && hasTimeElements(cell.z));
    return { text, datetime: text.includes('T') };
  }
  return { text: String(cell.v), datetime: false };
};

const isExcelDateFormat = (format: string): boolean => {
  return (XLSX.SSF as unknown as { is_date(value: string): boolean }).is_date(format);
};

const excelSerialDateText = (value: number, date1904: boolean, numberFormat: string): string => {
  if (value === 0) {
    return '';
  }
  const epoch = date1904
    ? Date.UTC(1904, 0, 1)
    : value < 60
      ? Date.UTC(1899, 11, 31)
      : Date.UTC(1899, 11, 30);
  const days = Math.trunc(value);
  const milliseconds = Math.round((value - days) * 86_400_000);
  return excelDateText(
    new Date(epoch + days * 86_400_000 + milliseconds),
    hasTimeElements(numberFormat),
  );
};

const hasTimeElements = (numberFormat: string): boolean => {
  return /[hs]/i.test(numberFormat.replace(/"[^"]*"|\[[^\]]*\]/g, ''));
};

const excelDateText = (value: unknown, forceDatetime: boolean): string => {
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.valueOf())) {
    return String(value);
  }
  const dateText = [
    date.getUTCFullYear(),
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
  ].join('-');
  const timeText = [
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
  ].join(':');
  return forceDatetime || timeText !== '00:00:00' ? `${dateText}T${timeText}` : dateText;
};

const pad2 = (value: number): string => {
  return String(value).padStart(2, '0');
};
