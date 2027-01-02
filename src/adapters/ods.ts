import * as XLSX from '@e965/xlsx';

import { type ReadInputOptions, readRawInputBuffer } from '@adapters/io';
import { classifyDateFormat, excelSerialDateText, WINDOWS_DATE_BASE } from '@adapters/xlsx/dates';
import type { XlsxSheet, XlsxWorkbook } from '@adapters/xlsx/types';

/**
 * Reads an OpenDocument spreadsheet, as saved by LibreOffice, into sheet rows.
 *
 * Dates, times, and durations use the same text as the XLSX reader.
 *
 * @param {string | undefined} pathOrDash - Filename, dash, or missing stdin selector.
 * @param {string} cwd - Working directory used to resolve a relative path.
 * @param {Pick<ReadInputOptions, 'stdin' | 'stdinBuffer' | 'readStdin' | 'readStdinBuffer'>} options - Injectable stdin sources.
 * @returns {Promise<XlsxWorkbook>} Parsed sheets in workbook order.
 * @throws {Error} When the input is not an ODS file.
 */
export const readOdsWorkbook = async (
  pathOrDash: string | undefined,
  cwd: string,
  options: Pick<ReadInputOptions, 'stdin' | 'stdinBuffer' | 'readStdin' | 'readStdinBuffer'> = {},
): Promise<XlsxWorkbook> => {
  const workbook = parseOds(await readRawInputBuffer(pathOrDash, { cwd, ...options }));
  return {
    sheets: workbook.SheetNames.map((name) => odsSheet(name, workbook.Sheets[name])),
  };
};

const parseOds = (buffer: Buffer): XLSX.WorkBook => {
  const message = 'The input is not an OpenDocument spreadsheet (ODS) file.';
  if (!buffer.includes('application/vnd.oasis.opendocument.spreadsheet')) throw new Error(message);
  // SheetJS prints a notice for number formats with conditions, which do not change any value here.
  const { error: printError } = console;
  console.error = () => undefined;
  try {
    return XLSX.read(buffer, { type: 'buffer', cellDates: false, cellNF: true });
  } catch (error) {
    throw new Error(message, { cause: error });
  } finally {
    console.error = printError;
  }
};

const odsSheet = (name: string, sheet: XLSX.WorkSheet): XlsxSheet => {
  const { e: end } = XLSX.utils.decode_range(sheet['!ref'] ?? 'A1');
  const rows = Array.from({ length: end.r + 1 }, (_row, r) =>
    Array.from({ length: end.c + 1 }, (_cell, c) =>
      odsCellText(sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject | undefined),
    ),
  );
  return { name, rows: rows.some((row) => row.some(Boolean)) ? rows : [] };
};

const odsCellText = (cell: XLSX.CellObject | undefined): string => {
  if (cell?.v === undefined) return '';
  if (cell.t === 'b') return cell.v ? 'True' : 'False';
  if (cell.t === 'e') return cell.w ?? '';
  const dated = cell.t === 'n' && typeof cell.z === 'string';
  return (dated && dateText(Number(cell.v), String(cell.z))) || String(cell.v);
};

const dateText = (serial: number, format: string): string | undefined => {
  const kind = classifyDateFormat(format);
  if (kind === undefined) return undefined;
  // SheetJS counts the days of an ODS date before 1900 from 1899-12-31, one day later than Excel.
  return serial < 1 && /[dy]/iu.test(format)
    ? excelSerialDateText(String(serial - 1), kind, Date.UTC(1900, 0, 1))
    : excelSerialDateText(String(serial), kind, WINDOWS_DATE_BASE);
};
