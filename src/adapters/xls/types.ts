import type { XlsxSheet } from '@adapters/xlsx';

/** XLS sheet data plus cell-level date-normalization provenance. */
export type XlsSheet = {
  /** Cells normalized from XLS date/datetime values, aligned with `rows`. */
  datetimeCells?: boolean[][];
} & XlsxSheet;

/** Parsed legacy Excel workbook and its reader warnings. */
export type XlsWorkbook = {
  /** Worksheets in workbook order. */
  sheets: XlsSheet[];
  /** Zero-based active worksheet when the workbook declares one. */
  activeSheetIndex?: number;
  /** Diagnostic lines for stderr, or empty text. */
  warnings: string;
  /**
   * Same text as `warnings`.
   * @deprecated Use `warnings`.
   */
  tableWarnings: string;
  /**
   * Always empty.
   * @deprecated Use `warnings`.
   */
  namesWarnings: string;
};

/** Workbook before the fields of version 1.0 are added. */
export type ParsedXlsWorkbook = Omit<XlsWorkbook, 'tableWarnings' | 'namesWarnings'>;
