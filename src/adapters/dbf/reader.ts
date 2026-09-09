import { isAbsolute, resolve } from 'node:path';

import { isMemoBackedDbfField, readDbfFields, validateDbfFields } from '@adapters/dbf/fields';
import { createDbfMemoResolver } from '@adapters/dbf/memo';
import type { DbfField, DbfMemoResolver, DbfTable } from '@adapters/dbf/types';
import { formatDbfValue } from '@adapters/dbf/values';
import { readFileBuffer } from '@adapters/io';

/**
 * Reads an on-disk DBF table and decodes active records to CSV-compatible text.
 *
 * DBF stdin is deliberately unsupported because memo sidecars require a source path.
 *
 * @param {string | undefined} pathOrDash - Input filename; dash and missing paths are rejected.
 * @param {string} cwd - Working directory used to resolve a relative path.
 * @param {string} encoding - Character encoding for descriptors and text fields.
 * @returns {Promise<DbfTable>} Decoded headers and non-deleted records.
 * @throws {Error} When source, descriptors, memo data, or record values are invalid.
 */
export const readDbfTable = async (
  pathOrDash: string | undefined,
  cwd: string,
  encoding = 'utf-8',
): Promise<DbfTable> => {
  if (!pathOrDash || pathOrDash === '-') {
    throw new Error(
      'ValueError: DBF files can not be converted from stdin. You must pass a filename.',
    );
  }

  const path = isAbsolute(pathOrDash) ? pathOrDash : resolve(cwd, pathOrDash);
  const buffer = await readFileBuffer(path, pathOrDash);
  const fields = readDbfFields(buffer, encoding);
  validateDbfFields(fields);
  const version = buffer[0];
  const hasMemoFields = fields.some((field) => isMemoBackedDbfField(field, version));
  const memo = hasMemoFields ? await createDbfMemoResolver(path, version, encoding) : undefined;
  return parseDbfTable(buffer, fields, version, encoding, memo);
};

const parseDbfTable = (
  buffer: Buffer,
  fields: readonly DbfField[],
  version: number,
  encoding: string,
  memo: DbfMemoResolver | undefined,
): DbfTable => {
  if (buffer.length < 33) throw new Error('Invalid DBF file');
  const headerLength = buffer.readUInt16LE(8);
  const recordLength = buffer.readUInt16LE(10);
  if (recordLength === 0) throw new Error('Invalid DBF file');

  const rows: string[][] = [];
  const recordLimit = memo ? buffer.readUInt32LE(4) : Number.POSITIVE_INFINITY;
  for (
    let offset = headerLength, recordIndex = 0;
    offset < buffer.length && recordIndex < recordLimit;
    offset += recordLength, recordIndex += 1
  ) {
    const marker = buffer[offset];
    if (marker === 0x1a) break;
    if (marker === 0x20) {
      rows.push(readDbfRecord(buffer, offset + 1, fields, version, encoding, memo));
    }
  }
  return { headers: fields.map((field) => field.name), rows };
};

const readDbfRecord = (
  buffer: Buffer,
  start: number,
  fields: readonly DbfField[],
  version: number,
  encoding: string,
  memo: DbfMemoResolver | undefined,
): string[] => {
  const row: string[] = [];
  let offset = start;
  for (const field of fields) {
    const raw = buffer.subarray(offset, offset + field.length);
    row.push(
      memo && isMemoBackedDbfField(field, version)
        ? memo(raw, field)
        : formatDbfValue(raw, field, encoding),
    );
    offset += field.length;
  }
  return row;
};
