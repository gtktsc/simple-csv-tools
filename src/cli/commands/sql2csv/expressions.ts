import { SQL_NULL_CELL, stringifySqlCellForExpression } from '@cli/commands/sql2csv/values';
import type { SqlCell } from '@csv-types/sql2csv';

/**
 * Splits a SELECT list on top-level commas while respecting quotes and parentheses.
 *
 * @param {string} selectList - SQL expression list without the SELECT keyword.
 * @returns {string[]} Trimmed expressions in source order.
 */
export const splitSelectExpressions = (selectList: string): string[] => {
  const expressions: string[] = [];
  let current = '';
  let quote: "'" | '"' | undefined;
  let depth = 0;

  for (let index = 0; index < selectList.length; index += 1) {
    const char = selectList[index];
    if ((char === "'" || char === '"') && quote === undefined) {
      quote = char;
      current += char;
      continue;
    }
    if (char === quote) {
      if (selectList[index + 1] === quote) {
        current += `${char}${char}`;
        index += 1;
        continue;
      }
      quote = undefined;
      current += char;
      continue;
    }
    if (quote === undefined && char === '(') {
      depth += 1;
      current += char;
      continue;
    }
    if (quote === undefined && char === ')') {
      depth = Math.max(0, depth - 1);
      current += char;
      continue;
    }
    if (char === ',' && quote === undefined && depth === 0) {
      expressions.push(current.trim());
      current = '';
      continue;
    }
    current += char;
  }

  if (current.trim().length > 0) {
    expressions.push(current.trim());
  }

  return expressions;
};

/**
 * Evaluates the supported literal-expression subset and resolves its output header.
 *
 * @param {string} expression - One SELECT-list expression.
 * @returns {{ header: string; value: SqlCell }} Header and compatibility cell value.
 */
export const parseSelectExpression = (expression: string): { header: string; value: SqlCell } => {
  const aliasMatch =
    /^(.+?)\s+as\s+((?:[A-Za-z_][A-Za-z0-9_]*)|(?:"(?:[^"]|"")*")|(?:\[(?:[^\]]|\]\])*\]))$/i.exec(
      expression,
    ) ?? /^(.+?)\s+([A-Za-z_][A-Za-z0-9_]*)$/i.exec(expression);
  const rawValue = aliasMatch?.[1].trim() ?? expression;
  const header = aliasMatch ? sqlIdentifierValue(aliasMatch[2]) : expression;
  return {
    header,
    value: sqlLiteralValue(rawValue),
  };
};

const sqlIdentifierValue = (identifier: string): string => {
  if (identifier.startsWith('"') && identifier.endsWith('"')) {
    return identifier.slice(1, -1).replaceAll('""', '"');
  }
  if (identifier.startsWith('[') && identifier.endsWith(']')) {
    return identifier.slice(1, -1).replaceAll(']]', ']');
  }

  return identifier;
};

/**
 * Evaluates the fallback SQL literal and scalar-function subset.
 *
 * @param {string} expression - SQL expression text.
 * @returns {SqlCell} Result cell or explicit SQL-null sentinel.
 */
export const sqlLiteralValue = (expression: string): SqlCell => {
  const trimmed = expression.trim();
  if (/^null$/i.test(trimmed)) {
    return SQL_NULL_CELL;
  }
  const concat = splitSqlConcat(trimmed);
  if (concat.length > 1) {
    return concat.map((part) => stringifySqlCellForExpression(sqlLiteralValue(part))).join('');
  }
  const lower = /^lower\((.+)\)$/i.exec(trimmed);
  if (lower) {
    return stringifySqlCellForExpression(sqlLiteralValue(lower[1])).toLowerCase();
  }
  const upper = /^upper\((.+)\)$/i.exec(trimmed);
  if (upper) {
    return stringifySqlCellForExpression(sqlLiteralValue(upper[1])).toUpperCase();
  }
  const coalesce = /^coalesce\((.+)\)$/i.exec(trimmed);
  if (coalesce) {
    for (const argument of splitSelectExpressions(coalesce[1])) {
      const value = sqlLiteralValue(argument);
      if (typeof value !== 'object') {
        return value;
      }
    }
    return SQL_NULL_CELL;
  }
  const addition = /^([+-]?\d+(?:\.\d+)?)\s*\+\s*([+-]?\d+(?:\.\d+)?)$/.exec(trimmed);
  if (addition) {
    return String(Number(addition[1]) + Number(addition[2]));
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replaceAll('""', '"');
  }
  return trimmed;
};

const splitSqlConcat = (expression: string): string[] => {
  const parts: string[] = [];
  let current = '';
  let quote: "'" | '"' | undefined;

  for (let index = 0; index < expression.length; index += 1) {
    const char = expression[index];
    if ((char === "'" || char === '"') && quote === undefined) {
      quote = char;
      current += char;
      continue;
    }
    if (char === quote) {
      if (expression[index + 1] === quote) {
        current += `${char}${char}`;
        index += 1;
        continue;
      }
      quote = undefined;
      current += char;
      continue;
    }
    if (quote === undefined && expression.startsWith('||', index)) {
      parts.push(current.trim());
      current = '';
      index += 1;
      continue;
    }
    current += char;
  }

  if (parts.length === 0) {
    return [expression];
  }

  parts.push(current.trim());
  return parts;
};
