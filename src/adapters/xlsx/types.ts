import type { ReadInputOptions } from '@adapters/io';

/** Parsed XLSX workbook metadata and worksheet content. */
export type XlsxWorkbook = {
  /** Worksheets in workbook order. */
  sheets: XlsxSheet[];
  /** Zero-based active worksheet when the workbook declares one. */
  activeSheetIndex?: number;
  /** Whether the source filename lacks the expected `.xlsx` extension. */
  unsupportedExtension?: boolean;
};

/** Worksheet name and rectangular CSV-compatible cell matrix. */
export type XlsxSheet = {
  /** Display name stored in workbook metadata. */
  name: string;
  /** Rows padded to the effective worksheet width. */
  rows: string[][];
};

/** Spreadsheet number-format category requiring temporal conversion. */
export type ExcelDateKind = 'date' | 'datetime' | 'time' | 'timedelta';

/** Workbook relationship resolving one sheet name to its ZIP member. */
export type WorkbookSheetReference = {
  /** Display name stored on the workbook sheet element. */
  name: string;
  /** Normalized ZIP path of the worksheet XML member. */
  path: string;
};

/** XLSX source overrides and worksheet-dimension trust policy. */
export type XlsxReadOptions = {
  /** Whether declared worksheet dimensions must be ignored and recalculated. */
  resetDimensions?: boolean;
} & Pick<ReadInputOptions, 'stdin' | 'stdinBuffer' | 'readStdin' | 'readStdinBuffer'>;

/** Trusted rectangular worksheet bounds using one-based Excel extents. */
export type WorksheetDimension = {
  /** Number of columns through the declared terminal cell. */
  maxColumn: number;
  /** Number of rows through the declared terminal cell. */
  maxRow: number;
};
