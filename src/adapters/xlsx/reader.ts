import { readRawInputBuffer } from '@adapters/io';
import { MAC_DATE_BASE, parseDateStyles, WINDOWS_DATE_BASE } from '@adapters/xlsx/dates';
import type { ExcelDateKind, XlsxReadOptions, XlsxWorkbook } from '@adapters/xlsx/types';
import {
  parseActiveSheetIndex,
  parseSharedStrings,
  parseWorkbookSheets,
} from '@adapters/xlsx/workbook';
import { parseWorksheetRows } from '@adapters/xlsx/worksheet';
import { parseXmlAttributes, requiredCapture } from '@adapters/xlsx/xml';
import { readZipEntries, readZipText } from '@adapters/xlsx/zip';

/**
 * Reads an XLSX ZIP package into CSV-compatible worksheet matrices.
 *
 * Shared strings, date styles, workbook relationships, and optional dimension
 * resets are resolved before sheet rows are exposed.
 *
 * @param {string | undefined} pathOrDash - Filename, dash, or missing stdin selector.
 * @param {string} cwd - Working directory used to resolve a relative path.
 * @param {XlsxReadOptions} options - Injectable stdin and dimension-reset settings.
 * @returns {Promise<XlsxWorkbook>} Parsed sheets and workbook-level metadata.
 * @throws {Error} When ZIP structure or required workbook members are invalid.
 */
export const readXlsxWorkbook = async (
  pathOrDash: string | undefined,
  cwd: string,
  options: XlsxReadOptions = {},
): Promise<XlsxWorkbook> => {
  const buffer = await readRawInputBuffer(pathOrDash, { cwd, ...options });
  const entries = readZipEntries(buffer);
  const workbookXml = readZipText(entries, 'xl/workbook.xml');
  const relationshipsXml = readZipText(entries, 'xl/_rels/workbook.xml.rels');
  const sharedStrings = optionalSharedStrings(entries);
  const dateStyles = optionalDateStyles(entries);
  const dateBase = workbookDateBase(workbookXml);
  const sheets = parseWorkbookSheets(workbookXml, relationshipsXml).map((sheet) => {
    const xml = readZipText(entries, sheet.path);
    return {
      name: sheet.name,
      rows: parseWorksheetRows(xml, sharedStrings, dateStyles, dateBase, options.resetDimensions),
      unsupportedExtension: xml.includes('<extLst'),
    };
  });
  return {
    activeSheetIndex: parseActiveSheetIndex(workbookXml),
    unsupportedExtension: sheets.some((sheet) => sheet.unsupportedExtension),
    sheets: sheets.map(({ name, rows }) => ({ name, rows })),
  };
};

const optionalSharedStrings = (entries: Map<string, Buffer>): string[] => {
  const xml = entries.get('xl/sharedStrings.xml')?.toString('utf8');
  return xml ? parseSharedStrings(xml) : [];
};

const optionalDateStyles = (entries: Map<string, Buffer>): Map<number, ExcelDateKind> => {
  const xml = entries.get('xl/styles.xml')?.toString('utf8');
  return xml ? parseDateStyles(xml) : new Map<number, ExcelDateKind>();
};

const workbookDateBase = (xml: string): number => {
  const properties = /<workbookPr\b([^>]*)\/?>/.exec(xml);
  const date1904 = properties
    ? parseXmlAttributes(requiredCapture(properties[1])).date1904?.toLowerCase()
    : undefined;
  return date1904 === '1' || date1904 === 'true' ? MAC_DATE_BASE : WINDOWS_DATE_BASE;
};
