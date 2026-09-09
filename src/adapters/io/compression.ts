import { gunzipSync } from 'node:zlib';

import { xz } from '@napi-rs/lzma';

import { decompressZstandardBuffer } from '@adapters/zstandard';
import { isNodeError } from '@helpers/node-errors';

/**
 * Fails explicitly for the recognized but unsupported Bzip2 extension.
 *
 * @param {string} path - User-facing input path.
 * @returns {void}
 * @throws {Error} When the path ends in `.bz2`.
 */
export const rejectBzip2Input = (path: string): void => {
  if (path.endsWith('.bz2')) {
    throw new Error('UnsupportedCompressionError: Bzip2 input is not supported');
  }
};

/**
 * Reports whether a compressed format currently requires whole-buffer decoding.
 *
 * @param {string} path - User-facing input path.
 * @returns {boolean} Whether XZ or Zstandard buffering is required.
 */
export const isBufferedCompression = (path: string): boolean =>
  path.endsWith('.xz') || path.endsWith('.zst') || path.endsWith('.zstd');

/**
 * Decompresses a complete buffer according to its filename extension.
 *
 * Unknown extensions return the original Buffer reference unchanged.
 *
 * @param {Buffer} buffer - Complete input bytes.
 * @param {string} path - User-facing path used for codec selection and diagnostics.
 * @returns {Promise<Buffer>} Decompressed bytes or the original uncompressed buffer.
 * @throws {Error} When compressed bytes are invalid or a codec is unavailable.
 */
export const decompressInput = async (buffer: Buffer, path: string): Promise<Buffer> => {
  try {
    if (path.endsWith('.gz')) return decompressGzip(buffer);
    if (path.endsWith('.xz')) return await xz.decompress(buffer);
    if (path.endsWith('.zst') || path.endsWith('.zstd')) {
      return await decompressZstandardBuffer(buffer);
    }
    return buffer;
  } catch (error) {
    throw compressedInputError(error, path);
  }
};

const decompressGzip = (buffer: Buffer): Buffer => {
  if (buffer.length === 0) return buffer;
  if (buffer[0] !== 0x1f || buffer[1] !== 0x8b) {
    throw new Error(`BadGzipFile: Not a gzipped file (${bytesLiteral(buffer.subarray(0, 2))})`);
  }
  try {
    return gunzipSync(buffer);
  } catch (error) {
    throw new Error(`BadGzipFile: ${(error as Error).message}`, { cause: error });
  }
};

/**
 * Normalizes codec and filesystem failures to stable diagnostic messages.
 *
 * @param {unknown} error - Failure raised while reading or decompressing input.
 * @param {string} path - User-facing path identifying the selected codec.
 * @returns {Error} Original recognized failure or a normalized wrapper.
 */
export const compressedInputError = (error: unknown, path: string): Error => {
  if (error instanceof Error && /^(BadGzipFile|OSError|LZMAError|ZstdError):/.test(error.message)) {
    return error;
  }
  if (path.endsWith('.xz')) {
    return new Error('LZMAError: Input format not supported by decoder', { cause: error });
  }
  if (path.endsWith('.zst') || path.endsWith('.zstd')) {
    return new Error('ZstdError: Invalid data stream', { cause: error });
  }
  return inputReadError(error, path);
};

const inputReadError = (error: unknown, displayPath: string): Error => {
  if (isNodeError(error) && error.code === 'ENOENT') {
    return new Error(`FileNotFoundError: [Errno 2] No such file or directory: '${displayPath}'`, {
      cause: error,
    });
  }
  if (isNodeError(error) && error.code === 'EISDIR') {
    return new Error(`IsADirectoryError: [Errno 21] Is a directory: '${displayPath}'`, {
      cause: error,
    });
  }
  return error instanceof Error ? error : new Error(String(error));
};

/**
 * Formats bytes using Python's deterministic ASCII `bytes` literal spelling.
 *
 * @param {Buffer} buffer - Arbitrary bytes, commonly a compression magic prefix.
 * @returns {string} Single-quoted escaped byte literal.
 */
export const bytesLiteral = (buffer: Buffer): string => {
  const body = [...buffer]
    .map((byte) => {
      if (byte === 0x5c) return '\\\\';
      if (byte === 0x27) return "\\'";
      if (byte >= 0x20 && byte <= 0x7e) return String.fromCharCode(byte);
      return `\\x${byte.toString(16).padStart(2, '0')}`;
    })
    .join('');
  return `b'${body}'`;
};
