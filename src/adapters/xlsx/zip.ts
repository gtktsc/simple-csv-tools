import { crc32, inflateRawSync } from 'node:zlib';

type ZipEntry = {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  crc32: number;
  localHeaderOffset: number;
};

/**
 * Validates and extracts every classic ZIP member from an XLSX package.
 *
 * Only stored and deflated entries are accepted; each decompressed payload is
 * checked against its central-directory CRC-32.
 *
 * @param {Buffer} buffer - Complete XLSX ZIP bytes.
 * @returns {Map<string, Buffer>} Decompressed members keyed by normalized path.
 * @throws {Error} When directory structure, compression, or checksums are invalid.
 */
export const readZipEntries = (buffer: Buffer): Map<string, Buffer> => {
  const centralDirectoryOffset = findCentralDirectoryOffset(buffer);
  const entryCount = buffer.readUInt16LE(centralDirectoryOffset + 10);
  let offset = buffer.readUInt32LE(centralDirectoryOffset + 16);
  const entries: ZipEntry[] = [];

  for (let index = 0; index < entryCount; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error('Invalid XLSX central directory');
    }
    const filenameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const filenameStart = offset + 46;
    entries.push(readCentralDirectoryEntry(buffer, offset, filenameStart, filenameLength));
    offset = filenameStart + filenameLength + extraLength + commentLength;
  }

  return new Map(entries.map((entry) => [entry.name, readZipEntry(buffer, entry)]));
};

const readCentralDirectoryEntry = (
  buffer: Buffer,
  offset: number,
  filenameStart: number,
  filenameLength: number,
): ZipEntry => ({
  name: buffer
    .subarray(filenameStart, filenameStart + filenameLength)
    .toString('utf8')
    .replaceAll('\\', '/'),
  compressionMethod: buffer.readUInt16LE(offset + 10),
  compressedSize: buffer.readUInt32LE(offset + 20),
  crc32: buffer.readUInt32LE(offset + 16),
  localHeaderOffset: buffer.readUInt32LE(offset + 42),
});

const findCentralDirectoryOffset = (buffer: Buffer): number => {
  const minimumOffset = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= minimumOffset; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error('Invalid XLSX file');
};

const readZipEntry = (buffer: Buffer, entry: ZipEntry): Buffer => {
  const offset = entry.localHeaderOffset;
  if (buffer.readUInt32LE(offset) !== 0x04034b50) {
    throw new Error('Invalid XLSX local header');
  }
  const filenameLength = buffer.readUInt16LE(offset + 26);
  const extraLength = buffer.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + filenameLength + extraLength;
  const compressed = buffer.subarray(dataStart, dataStart + entry.compressedSize);
  const content = decompressZipEntry(compressed, entry.compressionMethod);
  if (crc32(content) !== entry.crc32) {
    throw new Error(`BadZipFile: Bad CRC-32 for file '${entry.name}'`);
  }
  return content;
};

const decompressZipEntry = (compressed: Buffer, method: number): Buffer => {
  if (method === 0) return Buffer.from(compressed);
  if (method === 8) return inflateRawSync(compressed);
  throw new Error(`Unsupported XLSX compression method: ${method}`);
};

/**
 * Reads a required XLSX ZIP member as UTF-8 text.
 *
 * @param {Map<string, Buffer>} entries - Decompressed package members.
 * @param {string} path - Exact normalized member path.
 * @returns {string} UTF-8 member content.
 * @throws {Error} When the required member is absent.
 */
export const readZipText = (entries: Map<string, Buffer>, path: string): string => {
  const entry = entries.get(path);
  if (!entry) throw new Error(`Missing XLSX member: ${path}`);
  return entry.toString('utf8');
};
