import type { CsvRow, CsvScalar } from '@csv-types/public-csv';
import { rawCsvNumber } from '@services/parsing/csv-write';

const formulaStart = /^[=+\-@\t\r\n＝＋－＠]/u;
const plainNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu;
const castableNumber = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/iu;
const maximumExactDigits = 15;
const smallestExactNumber = 2 ** -1022;

/**
 * Stops a spreadsheet from running a cell as a formula.
 *
 * A leading apostrophe is added to text that starts like a formula. Plain
 * numbers such as `-5` stay unchanged.
 *
 * @param {string} value - Cell text.
 * @returns {string} Safe cell text.
 */
export const escapeFormula = (value: string): string =>
  formulaStart.test(value) && !plainNumber.test(value) ? `'${value}` : value;

/**
 * Converts a JavaScript value to a value the CSV writer understands.
 *
 * Dates become ISO 8601 text and objects become JSON. Missing values and
 * invalid dates become empty cells.
 *
 * @param {unknown} value - Any cell value.
 * @param {boolean} escapeFormulas - Whether text that looks like a formula is escaped.
 * @returns {unknown} Text, number, boolean, exact number marker, or null.
 */
export const writableCell = (value: unknown, escapeFormulas = false): unknown => {
  if (typeof value === 'bigint') return rawCsvNumber(value.toString());
  const cell = value instanceof Date ? dateText(value) : objectText(value);
  return escapeFormulas && typeof cell === 'string' ? escapeFormula(cell) : cell;
};

const dateText = (value: Date): string | null =>
  Number.isNaN(value.getTime()) ? null : value.toISOString();

const objectText = (value: unknown): unknown => {
  if (typeof value !== 'object' || value === null) return value;
  const json = JSON.stringify(value) ?? null;
  // A URL, for example, turns into one JSON string; the cell holds its text.
  return json?.startsWith('"') ? (JSON.parse(json) as string) : json;
};

/**
 * Converts cell text to a JavaScript value when no information is lost.
 *
 * Numbers with leading zeros, a leading plus, or more digits than a number can
 * hold stay as text, and so do dates.
 *
 * @param {string} value - Cell text.
 * @returns {CsvScalar} Null for an empty cell, otherwise a boolean, number, or the same text.
 */
export const castCsvCell = (value: string): CsvScalar => {
  if (value === '') return null;
  if (/^true$/iu.test(value)) return true;
  if (/^false$/iu.test(value)) return false;
  if (!castableNumber.test(value)) return value;
  const number = Number(value);
  const digits = value.replace(/e.*$/iu, '').replaceAll(/[-.]/gu, '').replace(/^0+/u, '').length;
  if (digits === 0) return number;
  const exact =
    digits <= maximumExactDigits || (/^-?\d+$/u.test(value) && Number.isSafeInteger(number));
  const inRange = Number.isFinite(number) && Math.abs(number) >= smallestExactNumber;
  return exact && inRange ? number : value;
};

/**
 * Reports whether a record has no text in any cell.
 *
 * @param {CsvRow} row - Parsed record.
 * @returns {boolean} Whether every cell is empty.
 */
export const isEmptyRow = (row: CsvRow): boolean => row.every((cell) => cell === '');
