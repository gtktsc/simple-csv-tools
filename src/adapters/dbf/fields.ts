import iconv from 'iconv-lite';

import type { DbfField } from '@adapters/dbf/types';

const DBFREAD_TYPES = new Set([
  '0',
  '+',
  '@',
  'B',
  'C',
  'D',
  'F',
  'G',
  'I',
  'L',
  'M',
  'N',
  'O',
  'P',
  'T',
  'V',
  'Y',
]);

const MEMO_TYPES = new Set(['G', 'M', 'P']);
const VFP_DOUBLE_VERSIONS = new Set([0x30, 0x31, 0x32]);

/**
 * Decodes DBF field descriptors in physical record order.
 *
 * @param {Buffer} buffer - Complete DBF file bytes.
 * @param {string} encoding - Character encoding for field names.
 * @returns {DbfField[]} Parsed descriptors through the header terminator.
 */
export const readDbfFields = (buffer: Buffer, encoding: string): DbfField[] => {
  const fields: DbfField[] = [];
  for (let offset = 32; offset < buffer.length && buffer[offset] !== 0x0d; offset += 32) {
    fields.push(readDbfField(buffer, offset, encoding));
  }
  return fields;
};

const readDbfField = (buffer: Buffer, offset: number, encoding: string): DbfField => {
  const nameEnd = buffer.indexOf(0, offset);
  const safeNameEnd = nameEnd === -1 || nameEnd > offset + 11 ? offset + 11 : nameEnd;
  const type = String.fromCharCode(buffer[offset + 11]);
  const lowLength = buffer[offset + 16];
  const decimals = buffer[offset + 17];
  return {
    name: iconv.decode(buffer.subarray(offset, safeNameEnd), encoding),
    type,
    length: type === 'C' ? lowLength | (decimals << 8) : lowLength,
    decimals: type === 'C' ? 0 : decimals,
  };
};

/**
 * Rejects unsupported DBF field codes and invalid fixed widths.
 *
 * @param {readonly DbfField[]} fields - Parsed descriptors to validate.
 * @returns {void}
 * @throws {Error} When a field cannot be decoded compatibly with dbfread.
 */
export const validateDbfFields = (fields: readonly DbfField[]): void => {
  for (const field of fields) {
    validateDbfField(field);
  }
};

const validateDbfField = (field: DbfField): void => {
  if (field.type === 'I' && field.length !== 4) {
    throw new Error(`ValueError: Field type I must have length 4 (was ${field.length})`);
  }
  if (field.type === 'L' && field.length !== 1) {
    throw new Error(`ValueError: Field type L must have length 1 (was ${field.length})`);
  }
  if (!DBFREAD_TYPES.has(field.type)) {
    throw new Error(`ValueError: Unknown field type: '${field.type}'`);
  }
};

/**
 * Reports whether a field stores an external memo-block reference.
 *
 * Visual FoxPro `B` fields are doubles; older versions use them as binary memos.
 *
 * @param {DbfField} field - Field descriptor.
 * @param {number} version - DBF format version byte.
 * @returns {boolean} Whether record bytes must be resolved through a memo file.
 */
export const isMemoBackedDbfField = (field: DbfField, version: number): boolean => {
  return MEMO_TYPES.has(field.type) || (field.type === 'B' && !isVfpDoubleVersion(version));
};

/**
 * Reports whether the DBF version assigns `B` fields to IEEE double values.
 *
 * @param {number} version - DBF format version byte.
 * @returns {boolean} Whether Visual FoxPro double semantics apply.
 */
export const isVfpDoubleVersion = (version: number): boolean => {
  return VFP_DOUBLE_VERSIONS.has(version);
};
