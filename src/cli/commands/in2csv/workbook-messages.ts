import { type XlsxWorkbook } from '@adapters/xlsx';
import { in2csvSourcePath } from '@cli/commands/in2csv/dispatch';
import type { In2csvArgs } from '@csv-types/in2csv';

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
 * Reproduces the workbook-library warning for unsupported XLSX extensions.
 *
 * @param {XlsxWorkbook} workbook - Parsed workbook metadata.
 * @returns {string} Compatibility warning or empty text.
 */
export const xlsxExtensionWarning = (workbook: XlsxWorkbook): string => {
  if (!workbook.unsupportedExtension) return '';
  return `${in2csvSourcePath}:329: UserWarning: Unknown extension is not supported and will be removed
  warn(msg)
`;
};

type XlsWorkbookWarningSource = {
  namesWarnings: string;
  tableWarnings: string;
};

/**
 * Combines XLS warnings relevant to the requested multi-sheet operation.
 *
 * @param {XlsWorkbookWarningSource} workbook - Warning fragments from workbook parsing.
 * @param {In2csvArgs} args - Sheet writing options.
 * @returns {string} Ordered warnings, or empty text when no sheets are written.
 */
export const xlsWriteWarnings = (workbook: XlsWorkbookWarningSource, args: In2csvArgs): string => {
  if (!args.writeSheets) {
    return '';
  }
  return `${args.writeSheets === '-' ? workbook.namesWarnings : ''}${workbook.tableWarnings}`;
};
