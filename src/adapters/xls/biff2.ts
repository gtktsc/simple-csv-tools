import iconv from 'iconv-lite';

import type { XlsWorkbook } from '@adapters/xls/types';

type State = { rows: string[][]; hasCodepage: boolean; codepage?: number };

/**
 * Parses a raw BIFF2 worksheet stream without requiring an OLE container.
 *
 * Sparse cells are padded to a rectangular matrix and missing codepages produce
 * the same warnings as xlrd.
 *
 * @param {Buffer} buffer - Complete BIFF2 stream bytes.
 * @param {string} encodingOverride - Optional character encoding for LABEL records.
 * @returns {XlsWorkbook} Single-sheet workbook and compatibility warnings.
 * @throws {Error} When BOF metadata or record bytes are invalid.
 */
export const parseBiff2Workbook = (buffer: Buffer, encodingOverride?: string): XlsWorkbook => {
  if (buffer.length < 4 || buffer.readUInt16LE(0) !== 0x0009) {
    throw new Error(
      `XLRDError: Unsupported format, or corrupt file: Expected BOF record; found ${bytesLiteral(buffer.subarray(0, 8))}`,
    );
  }
  const bofLength = buffer.readUInt16LE(2);
  if (bofLength < 4 || buffer.length < 4 + bofLength) {
    throw new Error(
      'XLRDError: Unsupported format, or corrupt file: Incomplete BOF record[2]; met end of file',
    );
  }
  const streamType = buffer.readUInt16LE(6);
  if (streamType !== 0x0010) {
    throw new Error(
      `XLRDError: Unsupported format, or corrupt file: BOF not workbook/worksheet: op=0x0009 vers=0x0000 strm=0x${streamType.toString(16).padStart(4, '0')} build=0 year=0 -> BIFF21`,
    );
  }
  const state: State = { rows: [], hasCodepage: false };
  let offset = 4 + bofLength;
  while (offset + 4 <= buffer.length) {
    const opcode = buffer.readUInt16LE(offset);
    const length = buffer.readUInt16LE(offset + 2);
    const dataStart = offset + 4;
    const data = buffer.subarray(dataStart, dataStart + length);
    offset = dataStart + length;
    if (applyRecord(state, opcode, data, encodingOverride)) break;
  }
  const width = Math.max(0, ...Array.from(state.rows, (row) => row?.length ?? 0));
  const rows = Array.from({ length: state.rows.length }, (_value, rowIndex) =>
    Array.from(
      { length: width },
      (_cell, columnIndex) => state.rows[rowIndex]?.[columnIndex] ?? '',
    ),
  );
  const warning =
    state.hasCodepage || encodingOverride
      ? ''
      : "*** No CODEPAGE record, no encoding_override: will use 'iso-8859-1'\n";
  return {
    sheets: [{ name: 'Sheet 1', rows }],
    tableWarnings: `*** WARNING: on_demand is not supported for this Excel version.\n*** Setting on_demand to False.\n${warning}`,
    namesWarnings: state.hasCodepage
      ? ''
      : "*** No CODEPAGE record, no encoding_override: will use 'iso-8859-1'\n",
  };
};

const applyRecord = (
  state: State,
  opcode: number,
  data: Buffer,
  encodingOverride: string | undefined,
): boolean => {
  if (opcode === 0x000a) return true;
  if (opcode === 0x0042) {
    state.hasCodepage = true;
    state.codepage = data.readUInt16LE(0);
    return false;
  }
  if (![0x0004, 0x0002, 0x0003, 0x0005].includes(opcode)) return false;
  const row = data.readUInt16LE(0);
  const column = data.readUInt16LE(2);
  if (opcode === 0x0004) {
    const size = data.readUInt8(7);
    setCell(
      state.rows,
      row,
      column,
      decodeLabel(data.subarray(8, 8 + size), encodingOverride, state.codepage),
    );
  } else if (opcode === 0x0002) {
    setCell(state.rows, row, column, `${data.readUInt16LE(7)}.0`);
  } else if (opcode === 0x0003) {
    setCell(state.rows, row, column, numberText(data.readDoubleLE(7)));
  } else {
    const value = data.readUInt8(7);
    setCell(
      state.rows,
      row,
      column,
      data.readUInt8(8) === 1 ? String(value) : value ? 'True' : 'False',
    );
  }
  return false;
};

const decodeLabel = (
  value: Buffer,
  override: string | undefined,
  codepage: number | undefined,
): string => {
  const encoding = override ?? biff2Encoding(codepage);
  const iconvEncoding =
    encoding.toLowerCase().replaceAll('-', '').replaceAll('_', '') === 'maclatin2'
      ? 'maccenteuro'
      : encoding;
  return iconv.decode(value, iconvEncoding);
};

const biff2Encoding = (codepage: number | undefined): string => {
  if (codepage === undefined) return 'iso-8859-1';
  const encoding = {
    1200: 'utf_16_le',
    10000: 'mac_roman',
    10006: 'mac_greek',
    10007: 'mac_cyrillic',
    10029: 'maccenteuro',
    10079: 'mac_iceland',
    10081: 'mac_turkish',
    32768: 'mac_roman',
    32769: 'cp1252',
  }[codepage];
  if (encoding) return encoding;
  return codepage >= 300 && codepage <= 1999 ? `cp${codepage}` : `unknown_codepage_${codepage}`;
};

const setCell = (rows: string[][], row: number, column: number, value: string): void => {
  rows[row] ??= [];
  rows[row][column] = value;
};

const numberText = (value: number): string =>
  Number.isInteger(value) ? `${value}.0` : String(value);

const bytesLiteral = (buffer: Buffer): string => {
  const body = [...buffer]
    .map((byte) => {
      if (byte === 0x5c) return '\\\\';
      if (byte === 0x27) return "\\'";
      if (byte === 0x0a) return '\\n';
      if (byte === 0x0d) return '\\r';
      if (byte === 0x09) return '\\t';
      if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
      return `\\x${byte.toString(16).padStart(2, '0')}`;
    })
    .join('');
  return `b'${body}'`;
};
