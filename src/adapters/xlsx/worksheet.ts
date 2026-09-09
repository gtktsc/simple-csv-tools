import { excelSerialDateText } from '@adapters/xlsx/dates';
import type { ExcelDateKind, WorksheetDimension } from '@adapters/xlsx/types';
import {
  parseXmlAttributes,
  readXmlTagText,
  requiredCapture,
  xmlTextRuns,
} from '@adapters/xlsx/xml';

/**
 * Parses worksheet XML into a rectangular matrix, resolving shared strings and date-styled numbers.
 * Trusted dimensions pad sparse cells; reset mode derives bounds from encountered cells.
 *
 * @param {string} xml - Complete worksheet XML member.
 * @param {readonly string[]} sharedStrings - Workbook shared-string table.
 * @param {ReadonlyMap<number, ExcelDateKind>} dateStyles - Temporal kind by style index.
 * @param {number} dateBase - UTC millisecond epoch for the workbook date system.
 * @param {boolean | undefined} resetDimensions - Whether declared bounds are ignored.
 * @returns {string[][]} Rectangular worksheet rows.
 * @throws {Error} When cell references or shared-string indexes are invalid.
 */
export const parseWorksheetRows = (
  xml: string,
  sharedStrings: readonly string[],
  dateStyles: ReadonlyMap<number, ExcelDateKind>,
  dateBase: number,
  resetDimensions: boolean | undefined,
): string[][] => {
  const declaredDimension = parseWorksheetDimension(xml);
  const dimension = trustWorksheetDimension(declaredDimension, resetDimensions)
    ? declaredDimension
    : undefined;
  const rows: string[][] = [];
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/|>([\s\S]*?)<\/row)>/g)) {
    appendWorksheetRow(rows, rowMatch, dimension, sharedStrings, dateStyles, dateBase);
  }
  if (dimension) {
    while (rows.length < dimension.maxRow) rows.push(blankWorksheetRow(dimension));
  }
  return rows;
};

const appendWorksheetRow = (
  rows: string[][],
  rowMatch: RegExpMatchArray,
  dimension: WorksheetDimension | undefined,
  sharedStrings: readonly string[],
  dateStyles: ReadonlyMap<number, ExcelDateKind>,
  dateBase: number,
): void => {
  const rowNumber = Number(parseXmlAttributes(requiredCapture(rowMatch[1])).r);
  const rowIndex = Number.isFinite(rowNumber) && rowNumber > 0 ? rowNumber - 1 : rows.length;
  if (dimension && rowIndex >= dimension.maxRow) return;
  while (rows.length < rowIndex) rows.push(blankWorksheetRow(dimension));
  const values = parseWorksheetCells(
    rowMatch[2] ?? '',
    dimension,
    sharedStrings,
    dateStyles,
    dateBase,
  );
  const width = dimension?.maxColumn ?? values.length;
  rows[rowIndex] = Array.from({ length: width }, (_value, index) => values[index] ?? '');
};

const parseWorksheetCells = (
  body: string,
  dimension: WorksheetDimension | undefined,
  sharedStrings: readonly string[],
  dateStyles: ReadonlyMap<number, ExcelDateKind>,
  dateBase: number,
): string[] => {
  const values: string[] = [];
  for (const cellMatch of body.matchAll(/<c\b([^>]*?)(?:\/|>([\s\S]*?)<\/c)>/g)) {
    const attributes = parseXmlAttributes(requiredCapture(cellMatch[1]));
    const columnIndex = attributes.r ? columnReferenceToIndex(attributes.r) : values.length;
    if (dimension && columnIndex >= dimension.maxColumn) continue;
    values[columnIndex] = readCellValue(
      cellMatch[2] ?? '',
      attributes,
      sharedStrings,
      dateStyles,
      dateBase,
    );
  }
  return values;
};

const trustWorksheetDimension = (
  dimension: WorksheetDimension | undefined,
  resetDimensions: boolean | undefined,
): dimension is WorksheetDimension => {
  if (!dimension || resetDimensions) return false;
  return !(resetDimensions === undefined && dimension.maxColumn === 1 && dimension.maxRow === 1);
};

const parseWorksheetDimension = (xml: string): WorksheetDimension | undefined => {
  const dimensionTag = /<dimension\b([^>]*)\/?>/.exec(xml);
  const ref = dimensionTag ? parseXmlAttributes(requiredCapture(dimensionTag[1])).ref : undefined;
  if (!ref) return undefined;
  const endReference = ref.slice(ref.lastIndexOf(':') + 1);
  const maxColumn = columnReferenceToIndex(endReference) + 1;
  const maxRow = rowReferenceToNumber(endReference);
  return maxColumn < 1 || maxRow < 1 ? undefined : { maxColumn, maxRow };
};

const blankWorksheetRow = (dimension: WorksheetDimension | undefined): string[] => {
  return Array.from({ length: dimension?.maxColumn ?? 0 }, () => '');
};

const readCellValue = (
  body: string,
  attributes: Record<string, string>,
  sharedStrings: readonly string[],
  dateStyles: ReadonlyMap<number, ExcelDateKind>,
  dateBase: number,
): string => {
  const type = attributes.t;
  if (type === 'inlineStr') return xmlTextRuns(body);
  if (type === 's') return readSharedStringCell(body, sharedStrings);
  if (type === 'b') return readBooleanCell(body);

  const rawValue = readXmlTagText(body, 'v');
  const style = attributes.s === undefined ? undefined : dateStyles.get(Number(attributes.s));
  if ((type === undefined || type === 'n') && style) {
    return excelSerialDateText(rawValue, style, dateBase);
  }
  if ((type === undefined || type === 'n') && rawValue !== '') return numericCellText(rawValue);
  return rawValue;
};

const readBooleanCell = (body: string): string => {
  const value = readXmlTagText(body, 'v');
  return value === '' ? '' : Number(value) !== 0 ? 'True' : 'False';
};

const readSharedStringCell = (body: string, sharedStrings: readonly string[]): string => {
  const indexText = readXmlTagText(body, 'v');
  if (indexText === '') return '';
  const normalizedIndex = indexText.trim();
  if (!/^[+-]?\d+$/.test(normalizedIndex)) {
    throw new Error(`ValueError: invalid literal for int() with base 10: '${indexText}'`);
  }
  const value = sharedStrings.at(Number(normalizedIndex));
  if (value === undefined) throw new Error('IndexError: list index out of range');
  return value;
};

const numericCellText = (rawValue: string): string => {
  const number = Number(rawValue);
  if (!Number.isFinite(number)) return rawValue;
  if (Object.is(number, -0) && (rawValue.includes('.') || /e/i.test(rawValue))) return '-0.0';
  return Number.isInteger(number) && rawValue.includes('.') ? `${number}.0` : String(number);
};

const columnReferenceToIndex = (reference: string): number => {
  const letters = (/^[A-Z]+/i.exec(reference) as RegExpExecArray)[0];
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + letter.charCodeAt(0) - 64;
  }
  return Math.max(0, index - 1);
};

const rowReferenceToNumber = (reference: string): number => {
  return Number((/[0-9]+$/.exec(reference) as RegExpExecArray)[0]);
};
