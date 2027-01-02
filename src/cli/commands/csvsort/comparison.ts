import { commonInferenceOptions, commonNullOptions } from '@cli/options';
import { isNullLike } from '@helpers/nulls';
import { compareDecimalValues } from '@services/inference/decimal-comparison';
import { exactTypedDecimalKey } from '@services/inference/exact-decimal';
import {
  canonicalTypedDecimalText,
  formatTypedCsvCell,
  parseTimeDeltaMicroseconds,
  parseTypedBoolean,
  type TypedColumnType,
} from '@services/inference/typed';
import { valueAt } from '@services/parsing/csv';

import { parseCsvsortArgs } from './arguments.js';

type CsvsortArgs = Awaited<ReturnType<typeof parseCsvsortArgs>>;

/** One sort key with the options that apply to its cells. */
export type SortColumn = {
  /** Zero-based column index. */
  id: number;
  /** Inferred category of the column. */
  type: TypedColumnType;
  /** Parsed options, adjusted for a text column. */
  args: CsvsortArgs;
  /** Whether values go from highest to lowest; empty cells stay last. */
  descending: boolean;
};

/**
 * Applies stable source-order tie breaking and optional reverse direction.
 *
 * @param {number} result - Primary row comparison result.
 * @param {number} leftIndex - Original zero-based position of the left row.
 * @param {number} rightIndex - Original zero-based position of the right row.
 * @param {boolean | undefined} reverse - Whether non-tie ordering is inverted.
 * @returns {number} Stable comparator result.
 */
export const stableCsvsortResult = (
  result: number,
  leftIndex: number,
  rightIndex: number,
  reverse: boolean | undefined,
): number => (result === 0 ? leftIndex - rightIndex : reverse ? -result : result);

/**
 * Builds csvsort inference settings with ISO `T` datetime normalization.
 *
 * @param {CsvsortArgs} args - Parsed locale, date, numeric, and null options.
 * @returns {object} Typed inference options used for sorting.
 */
export const csvsortInferenceOptions = (args: CsvsortArgs) => ({
  ...commonInferenceOptions(args),
  datetimeSeparator: 'T' as const,
});

/**
 * Compares two rows across ordered sort columns using inferred value categories.
 *
 * Missing and null-like cells sort after non-null values; exact decimals avoid
 * IEEE-754 ordering loss.
 *
 * @param {string[]} left - Left source row.
 * @param {string[]} right - Right source row.
 * @param {readonly SortColumn[]} columns - Sort keys in priority order.
 * @returns {number} Negative, zero, or positive comparator result.
 */
export const compareRows = (
  left: string[],
  right: string[],
  columns: readonly SortColumn[],
): number => {
  for (const column of columns) {
    const result = compareSortCells(left, right, column);
    if (result !== 0) return result;
  }
  return 0;
};

const compareSortCells = (
  left: readonly string[],
  right: readonly string[],
  { id, type, args, descending }: SortColumn,
): number => {
  const nullOptions = commonNullOptions(args);
  const leftNull = cellIsNull(valueAt(left, id), !(id in left), type, nullOptions);
  const rightNull = cellIsNull(valueAt(right, id), !(id in right), type, nullOptions);
  if (leftNull || rightNull) return compareNulls(leftNull, rightNull);
  const result = compareCells(valueAt(left, id), valueAt(right, id), type, args);
  return descending ? -result : result;
};

const compareCells = (
  left: string,
  right: string,
  columnType: TypedColumnType,
  args: CsvsortArgs,
): number => {
  if (columnType === 'boolean') return compareNumbers(booleanValue(left), booleanValue(right));
  if (columnType === 'timedelta') {
    return compareBigInts(
      parseTimeDeltaMicroseconds(left) as bigint,
      parseTimeDeltaMicroseconds(right) as bigint,
    );
  }
  if (columnType === 'datetime') return compareDateTimes(left, right, args);
  if (columnType === 'date') {
    const options = csvsortInferenceOptions(args);
    return compareCodePoints(
      formatTypedCsvCell(left, columnType, options),
      formatTypedCsvCell(right, columnType, options),
    );
  }
  if (columnType === 'number') return compareDecimalText(left, right, args.locale);
  return compareCodePoints(
    args.ignoreCase ? left.toUpperCase() : left,
    args.ignoreCase ? right.toUpperCase() : right,
  );
};

const cellIsNull = (
  value: string,
  missing: boolean,
  columnType: TypedColumnType,
  options: ReturnType<typeof commonNullOptions>,
): boolean =>
  missing ||
  isNullLike(value, options) ||
  (columnType === 'boolean' && parseTypedBoolean(value, options) === null);

const compareNulls = (left: boolean, right: boolean): number =>
  left === right ? 0 : left ? 1 : -1;
const booleanValue = (value: string): number => (parseTypedBoolean(value) ? 1 : 0);
const compareNumbers = (left: number, right: number): number =>
  left === right ? 0 : left < right ? -1 : 1;
const compareBigInts = (left: bigint, right: bigint): number =>
  left === right ? 0 : left < right ? -1 : 1;

const compareCodePoints = (left: string, right: string): number => {
  let leftIndex = 0;
  let rightIndex = 0;
  while (leftIndex < left.length && rightIndex < right.length) {
    const leftPoint = left.codePointAt(leftIndex) as number;
    const rightPoint = right.codePointAt(rightIndex) as number;
    if (leftPoint !== rightPoint) return leftPoint < rightPoint ? -1 : 1;
    leftIndex += leftPoint > 0xffff ? 2 : 1;
    rightIndex += rightPoint > 0xffff ? 2 : 1;
  }
  return leftIndex === left.length ? (rightIndex === right.length ? 0 : -1) : 1;
};

const compareDecimalText = (left: string, right: string, locale: string | undefined): number => {
  if (exactTypedDecimalKey(left, locale) === null || exactTypedDecimalKey(right, locale) === null) {
    throw new Error("InvalidOperation: [<class 'decimal.InvalidOperation'>]");
  }
  return compareDecimalValues(
    canonicalTypedDecimalText(left, locale) as string,
    canonicalTypedDecimalText(right, locale) as string,
  );
};

const compareDateTimes = (left: string, right: string, args: CsvsortArgs): number => {
  const options = csvsortInferenceOptions(args);
  const leftDateTime = exactDateTime(formatTypedCsvCell(left, 'datetime', options));
  const rightDateTime = exactDateTime(formatTypedCsvCell(right, 'datetime', options));
  if (leftDateTime.aware !== rightDateTime.aware)
    throw new Error("TypeError: can't compare offset-naive and offset-aware datetimes");
  return compareBigInts(leftDateTime.microseconds, rightDateTime.microseconds);
};

const exactDateTime = (value: string): { aware: boolean; microseconds: bigint } => {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})?$/.exec(
      value,
    ) as RegExpExecArray;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  date.setUTCHours(Number(match[4]), Number(match[5]), Number(match[6]), 0);
  const timezone = match[8];
  const fraction = BigInt((match[7] ?? '').padEnd(6, '0'));
  return {
    aware: timezone !== undefined,
    microseconds:
      BigInt(date.getTime()) * 1000n +
      fraction -
      BigInt(timezoneOffsetMinutes(timezone)) * 60_000_000n,
  };
};

const timezoneOffsetMinutes = (value: string | undefined): number => {
  if (!value || value === 'Z') return 0;
  const sign = value.startsWith('-') ? -1 : 1;
  return sign * (Number(value.slice(1, 3)) * 60 + Number(value.slice(4, 6)));
};
