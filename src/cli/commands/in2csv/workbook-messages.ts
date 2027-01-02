import { type XlsxWorkbook } from '@adapters/xlsx';
import { toolWarning } from '@helpers/warnings';

/**
 * Formats workbook sheet names as one line per sheet.
 *
 * @param {XlsxWorkbook} workbook - Parsed workbook metadata.
 * @returns {string} Newline-terminated names output.
 */
export const formatWorkbookNames = (workbook: XlsxWorkbook): string => {
  return workbook.sheets
    .map((sheet) => sheet.name)
    .join('\n')
    .concat(workbook.sheets.length > 0 ? '\n' : '');
};

/**
 * Warns about XLSX extensions that the reader ignores.
 *
 * @param {XlsxWorkbook} workbook - Parsed workbook metadata.
 * @returns {string} Warning line or empty text.
 */
export const xlsxExtensionWarning = (workbook: XlsxWorkbook): string => {
  if (!workbook.unsupportedExtension) return '';
  return toolWarning('the workbook uses an Excel extension that is ignored.');
};
