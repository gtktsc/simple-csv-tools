import { TextDecoder } from 'node:util';

import iconv from 'iconv-lite';

/**
 * Decodes input bytes with strict validation and encoding-specific compatibility checks.
 *
 * @param {Buffer} buffer - Complete decompressed input bytes.
 * @param {string} encoding - Python-compatible encoding name.
 * @returns {string} Decoded text with BOM handling deferred to the caller.
 * @throws {Error} With actionable encoding guidance when byte validation fails.
 */
export const decodeInputBuffer = (buffer: Buffer, encoding: string): string => {
  try {
    if (isAsciiEncoding(encoding)) {
      assertAsciiBytes(buffer);
      return iconv.decode(buffer, encoding, { stripBOM: false });
    }
    if (isWindows1252Encoding(encoding)) {
      assertWindows1252Bytes(buffer);
      return iconv.decode(buffer, encoding, { stripBOM: false });
    }
    if (isGbkEncoding(encoding)) {
      assertGbkBytes(buffer);
      return iconv.decode(buffer, encoding, { stripBOM: false });
    }
    if (isUtf8Encoding(encoding)) {
      if (isUtf8SigEncoding(encoding) && utf16BomEncoding(buffer)) return decodeUtf16(buffer);
      return new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: !isUtf8SigEncoding(encoding),
      }).decode(buffer);
    }
    if (isGenericUtf16Encoding(encoding)) return decodeUtf16(buffer);
    if (isUtf16Encoding(encoding)) {
      return new TextDecoder(encoding, {
        fatal: true,
        ignoreBOM: isExplicitUtf16Encoding(encoding),
      }).decode(buffer);
    }
    const text = iconv.decode(buffer, encoding, { stripBOM: false });
    if (text.includes('�') && !iconv.encode(text, encoding).equals(buffer)) {
      throw new Error('Input contains an invalid byte sequence');
    }
    return text;
  } catch (error) {
    throw inputEncodingError(error, encoding);
  }
};

const inputEncodingError = (cause: unknown, encoding: string): Error =>
  new Error(
    `Your file is not "${encoding}" encoded. Please specify the correct encoding with the --encoding flag. Use the -v flag to see the complete error.`,
    { cause },
  );

const utf16BomEncoding = (bytes: Uint8Array): 'utf-16le' | 'utf-16be' | undefined => {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const utf32 = bytes[2] === 0 && bytes[3] === 0;
  return bytes[0] === 0xff && bytes[1] === 0xfe && !utf32 ? 'utf-16le' : undefined;
};

/**
 * Converts input that starts with a UTF-16 byte-order mark to UTF-8.
 *
 * Excel saves "Unicode Text" files this way. Those two bytes are never valid
 * UTF-8, so other input passes through unchanged.
 *
 * @param {AsyncIterable<Uint8Array>} input - Raw input bytes.
 * @param {string} encoding - Requested encoding; only `utf-8-sig` is detected.
 * @returns {AsyncIterable<Uint8Array>} Input bytes, converted when needed.
 */
export async function* detectUtf16Input(
  input: AsyncIterable<Uint8Array>,
  encoding: string,
): AsyncIterable<Uint8Array> {
  if (!isUtf8SigEncoding(encoding)) {
    yield* input;
    return;
  }
  let head: Uint8Array | undefined = new Uint8Array();
  let decoder: TextDecoder | undefined;
  const convert = (chunk?: Uint8Array): Uint8Array => {
    if (!decoder) return chunk ?? new Uint8Array();
    try {
      return Buffer.from(decoder.decode(chunk, { stream: chunk !== undefined }));
    } catch (error) {
      throw inputEncodingError(error, 'utf-16');
    }
  };
  const start = (bytes: Uint8Array): Uint8Array => {
    const detected = utf16BomEncoding(bytes);
    decoder = detected && new TextDecoder(detected, { fatal: true });
    head = undefined;
    return convert(bytes);
  };
  for await (const chunk of input) {
    if (head === undefined) {
      yield convert(chunk);
      continue;
    }
    head = head.length === 0 ? chunk : Buffer.concat([head, chunk]);
    if (head.length >= 4) yield start(head);
  }
  if (head !== undefined && head.length > 0) yield start(head);
  yield convert();
}

/** Validates UTF-8 across chunk boundaries without changing bytes or BOM handling. */
export async function* validateUtf8Input(
  input: AsyncIterable<Uint8Array>,
  encoding: string,
): AsyncIterable<Uint8Array> {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const validate = (chunk?: Uint8Array): void => {
    try {
      decoder.decode(chunk, { stream: chunk !== undefined });
    } catch (error) {
      throw inputEncodingError(error, encoding);
    }
  };
  for await (const chunk of input) {
    validate(chunk);
    yield chunk;
  }
  validate();
}

const assertAsciiBytes = (buffer: Buffer): void => {
  if (buffer.some((byte) => byte > 0x7f)) throw new TypeError('Invalid ASCII byte');
};

const assertWindows1252Bytes = (buffer: Buffer): void => {
  const undefinedBytes = new Set([0x81, 0x8d, 0x8f, 0x90, 0x9d]);
  if (buffer.some((byte) => undefinedBytes.has(byte))) {
    throw new TypeError('Undefined Windows-1252 byte');
  }
};

const assertGbkBytes = (buffer: Buffer): void => {
  for (let index = 0; index < buffer.length; index += 1) {
    const lead = buffer[index];
    if (lead <= 0x7f) continue;
    const trail = buffer[index + 1];
    if (
      lead < 0x81 ||
      lead > 0xfe ||
      trail === undefined ||
      trail < 0x40 ||
      trail > 0xfe ||
      trail === 0x7f
    ) {
      throw new TypeError('Invalid GBK byte sequence');
    }
    index += 1;
  }
};

const decodeUtf16 = (buffer: Buffer): string => {
  if (buffer.length === 0) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: true }).decode(buffer);
  }
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: true }).decode(buffer);
  }
  throw new TypeError('UTF-16 stream does not start with BOM');
};

/**
 * Reports whether an encoding name is a supported UTF-8 alias.
 *
 * @param {string} encoding - User-provided encoding name.
 * @returns {boolean} Whether strict UTF-8 decoding applies.
 */
export const isUtf8Encoding = (encoding: string): boolean =>
  ['utf_8', 'utf8', 'u8', 'utf', 'cp65001', 'utf_8_sig'].includes(normalizedUtf8Key(encoding));

const isUtf8SigEncoding = (encoding: string): boolean =>
  normalizedUtf8Key(encoding) === 'utf_8_sig';
const normalizedUtf8Key = (encoding: string): string =>
  encoding.toLowerCase().replaceAll(/[\s-]+/g, '_');
const normalizedKey = (encoding: string): string =>
  encoding.toLowerCase().replaceAll(/[^a-z0-9]/g, '');
const isAsciiEncoding = (encoding: string): boolean =>
  ['ascii', 'usascii'].includes(normalizedKey(encoding));
const isWindows1252Encoding = (encoding: string): boolean =>
  ['cp1252', 'windows1252'].includes(normalizedKey(encoding));
const isGbkEncoding = (encoding: string): boolean =>
  ['cp936', 'gbk', 'ms936', 'windows936'].includes(normalizedKey(encoding));
const isUtf16Encoding = (encoding: string): boolean =>
  ['utf-16', 'utf16', 'utf-16le', 'utf16le', 'utf-16be', 'utf16be'].includes(
    encoding.toLowerCase(),
  );
const isGenericUtf16Encoding = (encoding: string): boolean =>
  ['utf-16', 'utf16'].includes(encoding.toLowerCase());
const isExplicitUtf16Encoding = (encoding: string): boolean =>
  ['utf16le', 'utf16be'].includes(normalizedKey(encoding));

const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/**
 * Removes a decoded BOM only for signature-aware UTF-8 and generic UTF-16 modes.
 *
 * @param {string} text - Content that may begin with a Unicode BOM.
 * @param {string} encoding - Encoding name that controls BOM semantics.
 * @returns {string} Normalized text or the original text for explicit encodings.
 */
export const normalizeDecodedInputBom = (text: string, encoding: string): string =>
  isUtf8SigEncoding(encoding) || isGenericUtf16Encoding(encoding) ? stripBom(text) : text;
