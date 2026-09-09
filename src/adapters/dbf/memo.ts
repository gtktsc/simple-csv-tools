import { readdir } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';

import iconv from 'iconv-lite';

import type { DbfField, DbfMemoReader, DbfMemoResolver, DbfMemoValue } from '@adapters/dbf/types';
import { dbfBytesLiteral } from '@adapters/dbf/values';
import { readFileBuffer } from '@adapters/io';

/**
 * Opens the matching DBT/FPT sidecar and builds a field-value resolver.
 *
 * Sidecar matching is case-insensitive within the DBF directory.
 *
 * @param {string} path - Absolute DBF path.
 * @param {number} version - DBF format version byte.
 * @param {string} encoding - Character encoding for text memo payloads.
 * @returns {Promise<DbfMemoResolver>} Resolver bound to the loaded memo container.
 * @throws {Error} When the sidecar is missing, unreadable, or structurally invalid.
 */
export const createDbfMemoResolver = async (
  path: string,
  version: number,
  encoding: string,
): Promise<DbfMemoResolver> => {
  const memoPath = await findMemoPath(path);
  const buffer = await readFileBuffer(memoPath, memoPath);
  const reader = createMemoReader(memoPath, buffer, version);
  return (raw, field) => formatMemoValue(field, reader(parseMemoIndex(raw)), encoding);
};

const parseMemoIndex = (raw: Buffer): number => {
  if (raw.length === 4) return raw.readUInt32LE(0);
  const text = raw.toString('ascii').trim();
  if (text === '' || [...raw].every((byte) => byte === 0x00 || byte === 0x20)) return 0;
  if (!/^[+-]?\d+$/.test(text)) {
    throw new Error(`ValueError: Memo index is not an integer: ${dbfBytesLiteral(raw)}`);
  }
  return Number(text);
};

const createMemoReader = (path: string, buffer: Buffer, version: number): DbfMemoReader => {
  if (extname(path).toLowerCase() === '.fpt') {
    const blockSize = buffer.readUInt16BE(6);
    return (index) => (index <= 0 ? undefined : readVfpMemo(buffer, index, blockSize));
  }
  if (version === 0x83) {
    return (index) =>
      index <= 0 ? undefined : { data: readDbase3Memo(buffer, index), binary: false };
  }
  return (index) =>
    index <= 0 ? undefined : { data: readDbase4Memo(buffer, index), binary: false };
};

const readVfpMemo = (buffer: Buffer, index: number, blockSize: number): DbfMemoValue => {
  const offset = index * blockSize;
  if (offset + 8 > buffer.length) {
    throw new Error('error: unpack requires a buffer of 8 bytes');
  }
  const type = buffer.readUInt32BE(offset);
  const length = buffer.readUInt32BE(offset + 4);
  const end = offset + 8 + length;
  if (end > buffer.length) {
    throw new Error('OSError: EOF reached while reading memo');
  }
  return { data: buffer.subarray(offset + 8, end), binary: type !== 1 };
};

const readDbase3Memo = (buffer: Buffer, index: number): Buffer => {
  const offset = index * 512;
  const end = buffer.indexOf(0x1a, offset);
  return buffer.subarray(offset, end === -1 ? buffer.length : end);
};

const readDbase4Memo = (buffer: Buffer, index: number): Buffer => {
  const offset = index * 512;
  if (offset + 8 > buffer.length) {
    throw new Error('error: unpack requires a buffer of 8 bytes');
  }
  const length = buffer.readUInt32LE(offset + 4);
  const data = buffer.subarray(offset + 8, offset + 8 + length);
  const end = data.indexOf(0x1f);
  return end === -1 ? data : data.subarray(0, end);
};

const formatMemoValue = (
  field: DbfField,
  value: DbfMemoValue | undefined,
  encoding: string,
): string => {
  if (value === undefined) return '';
  if (field.type === 'M' && !value.binary) return iconv.decode(value.data, encoding);
  return dbfBytesLiteral(value.data);
};

const findMemoPath = async (path: string): Promise<string> => {
  const directory = dirname(path);
  const stem = basename(path, extname(path));
  const entries = await readdir(directory);
  for (const extension of ['.fpt', '.dbt']) {
    const expected = `${stem}${extension}`.toLowerCase();
    const entry = entries.find((candidate) => candidate.toLowerCase() === expected);
    if (entry !== undefined) return join(directory, entry);
  }
  throw new Error(`MissingMemoFile: missing memo file for ${path}`);
};
