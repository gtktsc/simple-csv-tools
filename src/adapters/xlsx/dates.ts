import type { ExcelDateKind } from '@adapters/xlsx/types';
import { parseXmlAttributes, requiredCapture } from '@adapters/xlsx/xml';
import { formatTimeDeltaSeconds } from '@services/inference/typed';

/** UTC millisecond epoch for Excel's Windows 1900 date system. */
export const WINDOWS_DATE_BASE = Date.UTC(1899, 11, 30);
/** UTC millisecond epoch for Excel's Macintosh 1904 date system. */
export const MAC_DATE_BASE = Date.UTC(1904, 0, 1);

const WINDOWS_EARLY_DATE_BASE = Date.UTC(1899, 11, 31);

const BUILTIN_DATE_FORMATS = new Map<number, ExcelDateKind>([
  [14, 'date'],
  [15, 'date'],
  [16, 'date'],
  [17, 'date'],
  [18, 'time'],
  [19, 'time'],
  [20, 'time'],
  [21, 'time'],
  [22, 'datetime'],
  [27, 'date'],
  [28, 'date'],
  [29, 'date'],
  [30, 'date'],
  [31, 'date'],
  [32, 'datetime'],
  [33, 'datetime'],
  [34, 'datetime'],
  [35, 'datetime'],
  [36, 'date'],
  [45, 'time'],
  [46, 'timedelta'],
  [47, 'time'],
  [50, 'date'],
  [51, 'date'],
  [52, 'date'],
  [53, 'date'],
  [54, 'date'],
  [55, 'date'],
  [56, 'date'],
  [57, 'date'],
  [58, 'date'],
]);

/**
 * Maps XLSX cell style indexes to temporal value categories.
 *
 * Built-in format IDs are combined with workbook-defined format codes.
 *
 * @param {string} xml - Complete styles XML member.
 * @returns {Map<number, ExcelDateKind>} Temporal category keyed by zero-based style index.
 */
export const parseDateStyles = (xml: string): Map<number, ExcelDateKind> => {
  const customFormats = parseCustomDateFormats(xml);
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? '';
  const styles = new Map<number, ExcelDateKind>();
  let styleIndex = 0;
  for (const match of cellXfs.matchAll(/<xf\b([^>]*)\/?>/g)) {
    const attributes = parseXmlAttributes(requiredCapture(match[1]));
    const numFmtId = Number(attributes.numFmtId ?? 0);
    const kind = customFormats.get(numFmtId) ?? BUILTIN_DATE_FORMATS.get(numFmtId);
    if (kind) styles.set(styleIndex, kind);
    styleIndex += 1;
  }
  return styles;
};

const parseCustomDateFormats = (xml: string): Map<number, ExcelDateKind> => {
  const formats = new Map<number, ExcelDateKind>();
  for (const match of xml.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
    const attributes = parseXmlAttributes(requiredCapture(match[1]));
    const id = Number(attributes.numFmtId);
    const kind = attributes.formatCode ? classifyDateFormat(attributes.formatCode) : undefined;
    if (Number.isFinite(id) && kind) formats.set(id, kind);
  }
  return formats;
};

/**
 * Finds the temporal category of a spreadsheet number format.
 *
 * @param {string} formatCode - Number format such as `yyyy-mm-dd` or `[h]:mm`.
 * @returns {ExcelDateKind | undefined} Category, or undefined for a number or text format.
 */
export const classifyDateFormat = (formatCode: string): ExcelDateKind | undefined => {
  const firstSection = requiredCapture(formatCode.split(';', 1)[0]);
  if (
    /\[h{1,2}\](?::mm(?::ss(?:\.0*)?)?)?|\[m{1,2}\](?::ss(?:\.0*)?)?|\[s{1,2}\](?:\.0*)?/i.test(
      firstSection,
    )
  ) {
    return 'timedelta';
  }
  const normalized = firstSection
    .replace(/"[^"]*"/g, '')
    .replace(/\[(?!h{1,2}]|m{1,2}]|s{1,2}])[^\]]*]/gi, '')
    .replace(/\\./g, '')
    .toLowerCase();
  const hasDate = /[dy]/.test(normalized);
  const hasTime = /[hs]/.test(normalized);
  const hasMonthOrMinute = /m/.test(normalized);
  if (hasDate && hasTime) return 'datetime';
  if (hasDate) return 'date';
  if (hasTime || hasMonthOrMinute) return 'time';
  return undefined;
};

/**
 * Converts an Excel serial value to date, time, datetime, or duration text.
 *
 * Milliseconds use half-even rounding, and the Windows leap-year bug is retained
 * for early serial dates.
 *
 * @param {string} rawValue - Numeric cell text from worksheet XML.
 * @param {ExcelDateKind} kind - Temporal category selected by cell style.
 * @param {number} dateBase - UTC millisecond epoch for the workbook date system.
 * @returns {string} CSV-compatible temporal text, or original text when non-numeric.
 */
export const excelSerialDateText = (
  rawValue: string,
  kind: ExcelDateKind,
  dateBase: number,
): string => {
  const serial = Number(rawValue);
  if (!Number.isFinite(serial)) return rawValue;
  const milliseconds = roundHalfEven(serial * 86_400_000);
  if (kind === 'timedelta') return formatTimeDeltaSeconds(milliseconds / 1000);

  const base =
    dateBase === WINDOWS_DATE_BASE && serial > 0 && serial < 60
      ? WINDOWS_EARLY_DATE_BASE
      : dateBase;
  return formatExcelDate(new Date(base + milliseconds), serial, milliseconds);
};

const formatExcelDate = (date: Date, serial: number, milliseconds: number): string => {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  const second = String(date.getUTCSeconds()).padStart(2, '0');
  const fraction = date.getUTCMilliseconds();
  const time =
    fraction === 0
      ? `${hour}:${minute}:${second}`
      : `${hour}:${minute}:${second}.${String(fraction).padStart(3, '0')}000`;
  if (serial >= 0 && serial < 1 && milliseconds < 86_400_000) return time;
  if (time === '00:00:00') return `${year}-${month}-${day}`;
  return `${year}-${month}-${day} ${time}`;
};

const roundHalfEven = (value: number): number => {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
};
