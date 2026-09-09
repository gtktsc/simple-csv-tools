import { TextDecoder } from 'node:util';

import iconv from 'iconv-lite';

const STRICT_FIXED_WIDTH_ENCODING_KEYS = new Set([
  'utf8',
  'utf8sig',
  'utf16le',
  'utf16be',
  'latin1',
  'iso88591',
  'l1',
]);

/**
 * Produces a case- and separator-insensitive encoding lookup key.
 *
 * @param {string} encoding - User-provided encoding name.
 * @returns {string} Lowercase encoding name without hyphens or underscores.
 */
export const normalizedEncodingKey = (encoding: string): string => {
  return encoding.toLowerCase().replaceAll(/[-_]/g, '');
};

/**
 * Maps Python's UTF-8-with-signature alias to the underlying decoder encoding.
 *
 * @param {string} encoding - User-provided encoding name.
 * @returns {string} Encoding passed to iconv and TextDecoder.
 */
export const normalizedFixedWidthEncoding = (encoding: string): string => {
  return normalizedEncodingKey(encoding) === 'utf8sig' ? 'utf-8' : encoding;
};

/**
 * Creates a fatal platform decoder when the runtime supports the encoding.
 *
 * @param {string} encoding - Normalized encoding name.
 * @returns {TextDecoder | undefined} Strict decoder or undefined when unsupported.
 */
export const strictTextDecoder = (encoding: string): TextDecoder | undefined => {
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
  } catch {
    return undefined;
  }
};

/**
 * Reports whether iconv recognizes a fixed-width byte encoding.
 *
 * @param {string} encoding - User-provided encoding name.
 * @returns {boolean} Whether byte decoding can be attempted.
 */
export const fixedWidthEncodingExists = (encoding: string): boolean => {
  return iconv.encodingExists(normalizedFixedWidthEncoding(encoding));
};

/**
 * Reports whether encoded bytes support strict incremental decoding.
 * @param {string} encoding - Encoding name accepted by the conversion API.
 * @returns {boolean} Whether strict incremental decoding is supported.
 */
export const fixedWidthEncodingSupportsStrictStreaming = (encoding: string): boolean => {
  return (
    fixedWidthEncodingExists(encoding) &&
    STRICT_FIXED_WIDTH_ENCODING_KEYS.has(normalizedEncodingKey(encoding)) &&
    strictTextDecoder(normalizedFixedWidthEncoding(encoding)) !== undefined
  );
};
