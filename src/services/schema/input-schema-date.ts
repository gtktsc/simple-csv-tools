/**
 * Formats a schema date or datetime value after exact token validation.
 *
 * @param {string} value - Source temporal text.
 * @param {string} format - Explicit schema token pattern.
 * @param {boolean} datetime - Whether time tokens are required.
 * @returns {string} Canonical date or space-separated datetime text.
 */
export const formatSchemaDateValue = (value: string, format: string, datetime: boolean): string => {
  const tokens = dateFormatTokens(format, datetime);
  const match = tokens.pattern.exec(value.trim());
  if (!match)
    throw new Error(`value does not match ${datetime ? 'datetime' : 'date'} format ${format}`);
  const parts = Object.fromEntries(
    tokens.names.map((name, index) => [name, Number(match[index + 1])]),
  );
  const year = parts.yyyy;
  const month = parts.MM;
  const day = parts.dd;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    throw new Error('invalid calendar date');
  }
  const date = `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
  if (!datetime) return date;
  const hour = parts.HH;
  const minute = parts.mm;
  const second = parts.ss;
  if (hour > 23 || minute > 59 || second > 59) throw new Error('invalid clock time');
  return `${date} ${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}`;
};

/**
 * Validates supported schema date tokens and required date or datetime components.
 *
 * @param {string} format - Explicit schema token pattern.
 * @param {boolean} datetime - Whether time tokens are required.
 * @returns {void}
 */
export const validateSchemaDateFormat = (format: string, datetime: boolean): void => {
  dateFormatTokens(format, datetime);
};

const dateFormatTokens = (
  format: string,
  requireDatetime?: boolean,
): { readonly pattern: RegExp; readonly names: string[] } => {
  const names: string[] = [];
  let pattern = '^';
  for (let index = 0; index < format.length; ) {
    const token = ['yyyy', 'MM', 'dd', 'HH', 'mm', 'ss'].find((candidate) =>
      format.startsWith(candidate, index),
    );
    if (token) {
      if (names.includes(token)) throw new Error(`date format repeats token ${token}`);
      names.push(token);
      pattern += token === 'yyyy' ? '(\\d{4})' : '(\\d{2})';
      index += token.length;
    } else {
      const character = format[index];
      if (/[A-Za-z]/.test(character))
        throw new Error(`unsupported date format token near ${character}`);
      pattern += escapeRegExp(character);
      index += 1;
    }
  }
  const required = requireDatetime ? ['yyyy', 'MM', 'dd', 'HH', 'mm', 'ss'] : ['yyyy', 'MM', 'dd'];
  for (const token of required) {
    if (!names.includes(token)) throw new Error(`date format requires token ${token}`);
  }
  if (!requireDatetime && names.some((token) => ['HH', 'mm', 'ss'].includes(token))) {
    throw new Error('date format must not include time tokens');
  }
  return { pattern: new RegExp(`${pattern}$`), names };
};

const daysInMonth = (year: number, month: number): number =>
  [31, leapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];

const leapYear = (year: number): boolean =>
  year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

const pad = (value: number, length: number): string => String(value).padStart(length, '0');

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
