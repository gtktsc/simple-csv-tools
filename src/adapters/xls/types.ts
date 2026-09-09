import type { XlsxSheet } from '@adapters/xlsx';

/** XLS sheet data plus cell-level date-normalization provenance. */
export type XlsSheet = {
  /** Cells normalized from XLS date/datetime values, aligned with `rows`. */
  datetimeCells?: boolean[][];
} & XlsxSheet;

/** Parsed legacy Excel workbook and xlrd-compatible warnings. */
export type XlsWorkbook = {
  /** Worksheets in workbook order. */
  sheets: XlsSheet[];
  /** Zero-based active worksheet when the workbook declares one. */
  activeSheetIndex?: number;
  /** Warnings emitted while reading worksheet tables. */
  tableWarnings: string;
  /** Warnings emitted while reading workbook names. */
  namesWarnings: string;
};
