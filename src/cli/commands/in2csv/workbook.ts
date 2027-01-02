import { writeFile } from 'node:fs/promises';
import { extname, isAbsolute, resolve } from 'node:path';

import { type ParsedXlsWorkbook, type XlsSheet } from '@adapters/xls';
import { type XlsxSheet, type XlsxWorkbook } from '@adapters/xlsx';
import {
  finalizeIn2csv,
  in2csvInferenceOptions,
  normalizeIn2csvHeaders,
} from '@cli/commands/in2csv/dispatch';
import { jsonTypeName } from '@cli/commands/in2csv/json';
import { CliError } from '@cli/errors';
import type { In2csvArgs } from '@csv-types/in2csv';
import { makeDefaultHeaders } from '@helpers/default-headers';
import { isJsonObject, jsonGet, jsonHas } from '@helpers/json-values';
import { formatTypedCsvRows, inferTypedColumnTypes } from '@services/inference/typed';

export { formatWorkbookNames, xlsxExtensionWarning } from './workbook-messages.js';

/**
 * Selects a named JSON member while preserving iterable roots unchanged.
 *
 * @param {unknown} value - Parsed JSON root.
 * @param {string | undefined} key - Optional object member name.
 * @returns {unknown} Selected member or original iterable value.
 */
export const resolveJsonKey = (value: unknown, key: string | undefined): unknown => {
  if (!key) {
    return value;
  }
  if (Array.isArray(value) || typeof value === 'string') {
    return value;
  }
  if (!isJsonObject(value)) {
    throw new Error(`TypeError: '${jsonTypeName(value)}' object is not iterable`);
  }
  if (jsonHas(value, key)) {
    return jsonGet(value, key);
  }
  throw new CliError(`KeyError: '${key}'`, 1);
};

/**
 * Selects a workbook sheet by name or active-sheet fallback.
 *
 * @param {{ sheets: TSheet[]; activeSheetIndex?: number }} workbook - Available sheets and optional active index.
 * @param {string | undefined} sheetName - Explicit sheet name.
 * @returns {TSheet} Selected sheet.
 */
export const selectWorkbookSheet = <TSheet extends XlsxSheet>(
  workbook: { sheets: TSheet[]; activeSheetIndex?: number },
  sheetName: string | undefined,
): TSheet => {
  if (!sheetName) {
    const activeSheet = workbook.sheets[workbook.activeSheetIndex ?? 0] ?? workbook.sheets[0];
    if (activeSheet) {
      return activeSheet;
    }
    throw new Error('XLSX workbook contains no sheets');
  }

  const sheet = workbook.sheets.find((candidate) => candidate.name === sheetName);
  if (!sheet) {
    throw new Error(`KeyError: 'Worksheet ${sheetName} does not exist.'`);
  }
  return sheet;
};

/**
 * Writes selected XLSX sheets beside the source using deterministic suffixes.
 *
 * @param {XlsxWorkbook} workbook - Parsed XLSX workbook.
 * @param {In2csvArgs} args - Sheet selection and output options.
 * @param {string | undefined} file - Source path used to derive output names.
 * @param {string} cwd - Working directory for relative outputs.
 * @returns {Promise<void>}
 */
export const writeWorkbookSheets = async (
  workbook: XlsxWorkbook,
  args: In2csvArgs,
  file: string | undefined,
  cwd: string,
): Promise<void> => {
  if (!args.writeSheets) {
    return;
  }

  const sheets = selectWorkbookSheets(workbook, args.writeSheets);
  const base = outputBasePath(file, cwd);
  const outputs = workbookSheetOutputs(sheets, Boolean(args.useSheetNames));

  await Promise.all(
    outputs.map(async ({ sheet, suffix }) => {
      await writeFile(
        `${base}_${suffix}.csv`,
        finalizeIn2csv(normalizeIn2csvHeaders(excelCsvRows(sheet.rows, args), cwd).rows, {
          ...args,
          addBom: false,
        }),
      );
    }),
  );
};

/**
 * Writes selected legacy XLS sheets beside the source using deterministic suffixes.
 *
 * @param {ParsedXlsWorkbook} workbook - Parsed XLS workbook.
 * @param {In2csvArgs} args - Sheet selection and output options.
 * @param {string | undefined} file - Source path used to derive output names.
 * @param {string} cwd - Working directory for relative outputs.
 * @returns {Promise<void>}
 */
export const writeXlsWorkbookSheets = async (
  workbook: ParsedXlsWorkbook,
  args: In2csvArgs,
  file: string | undefined,
  cwd: string,
): Promise<void> => {
  if (!args.writeSheets) {
    return;
  }

  const sheets = selectWorkbookSheets(workbook, args.writeSheets);
  const base = outputBasePath(file, cwd);
  const outputs = workbookSheetOutputs(sheets, Boolean(args.useSheetNames));

  await Promise.all(
    outputs.map(async ({ sheet, suffix }) => {
      await writeFile(
        `${base}_${suffix}.csv`,
        finalizeIn2csv(normalizeIn2csvHeaders(excelRawCsvRows(sheet, args), cwd).rows, {
          ...args,
          addBom: false,
        }),
      );
    }),
  );
};

const selectWorkbookSheets = <TSheet extends XlsxSheet>(
  workbook: { sheets: TSheet[]; activeSheetIndex?: number },
  selector: string,
): TSheet[] => {
  if (selector === '-') {
    return workbook.sheets;
  }

  return selector.split(',').map((sheetName) => {
    if (/^\d+$/.test(sheetName)) {
      const sheet = workbook.sheets[Number(sheetName)];
      if (sheet) {
        return sheet;
      }
      throw new Error(`Sheet ${sheetName} not found`);
    }
    return selectWorkbookSheet(workbook, sheetName);
  });
};

const workbookSheetOutputs = <TSheet extends XlsxSheet>(
  sheets: readonly TSheet[],
  useSheetNames: boolean,
): Array<{ sheet: TSheet; suffix: string }> => {
  return sheets.map((sheet, index) => ({
    sheet,
    suffix: useSheetNames ? validateWorkbookSheetFilename(sheet.name) : String(index),
  }));
};

const validateWorkbookSheetFilename = (name: string): string => {
  if (name.length === 0) {
    throw new Error('ValueError: Title must have at least one character');
  }
  const invalidCharacters = '<>:"/\\|?*[]';
  const invalid = Array.from(name).find(
    (character) => invalidCharacters.includes(character) || character.charCodeAt(0) < 0x20,
  );
  if (invalid) {
    throw new Error(`ValueError: Invalid character ${invalid} found in sheet title`);
  }
  if (name === '.' || name === '..') {
    throw new Error(`ValueError: Invalid path segment ${name} found in sheet title`);
  }
  return name;
};

const outputBasePath = (file: string | undefined, cwd: string): string => {
  if (!file || file === '-') {
    return resolve(cwd, 'stdin');
  }

  const path = isAbsolute(file) ? file : resolve(cwd, file);
  const extension = extname(path);
  return extension ? path.slice(0, -extension.length) : path;
};

/**
 * Applies header, skipping, width, and inference rules to XLSX rows.
 *
 * @param {readonly string[][]} rows - Raw worksheet rows.
 * @param {In2csvArgs} args - Header and inference options.
 * @returns {string[][]} Rectangular CSV-ready rows.
 */
export const excelCsvRows = (rows: readonly string[][], args: In2csvArgs): string[][] => {
  const skippedRows = rows.slice(args.skipLines ?? 0);

  if (args.noHeaderRow) {
    const width = Math.max(0, ...skippedRows.map((row) => row.length));
    return [
      makeDefaultHeaders(width),
      ...formatExcelDataRows(skippedRows, makeDefaultHeaders(width), args),
    ];
  }

  const [headers = [], ...dataRows] = skippedRows;
  return [headers, ...formatExcelDataRows(dataRows, headers, args)];
};

/**
 * Applies header and inference rules to legacy XLS rows with datetime metadata.
 *
 * @param {XlsSheet} sheet - Parsed XLS sheet and cell metadata.
 * @param {In2csvArgs} args - Header and inference options.
 * @returns {string[][]} Rectangular CSV-ready rows.
 */
export const excelRawCsvRows = (sheet: XlsSheet, args: In2csvArgs): string[][] => {
  const skipLines = args.skipLines ?? 0;
  const skippedRows = sheet.rows.slice(skipLines);
  const skippedDatetimeCells = sheet.datetimeCells?.slice(skipLines);
  const formatRow = (row: readonly string[], rowIndex: number): string[] =>
    args.noInference
      ? row.map((value, columnIndex) =>
          xlsNoInferenceCellText(value, skippedDatetimeCells?.[rowIndex]?.[columnIndex] === true),
        )
      : [...row];

  if (args.noHeaderRow) {
    const width = Math.max(0, ...skippedRows.map((row) => row.length));
    return [
      makeDefaultHeaders(width),
      ...skippedRows.map((row, rowIndex) => {
        const formatted = formatRow(row, rowIndex);
        return Array.from({ length: width }, (_value, index) => formatted[index] ?? '');
      }),
    ];
  }

  const [headers = [], ...dataRows] = skippedRows;
  return [
    headers,
    ...dataRows.map((row, rowIndex) => {
      const formatted = formatRow(row, rowIndex + 1);
      return Array.from({ length: headers.length }, (_value, index) => formatted[index] ?? '');
    }),
  ];
};

const xlsNoInferenceCellText = (value: string, datetime: boolean): string => {
  return datetime ? value.replace('T', ' ') : value;
};

const formatExcelDataRows = (
  rows: readonly string[][],
  headers: readonly string[],
  args: In2csvArgs,
): string[][] => {
  if (args.noInference) return rows.map((row) => headers.map((_, index) => row[index] ?? ''));
  const options = in2csvInferenceOptions(args, headers);
  return formatTypedCsvRows(rows, inferTypedColumnTypes(rows, headers.length, options), options);
};

export { in2csvInferenceOptions } from './dispatch.js';
