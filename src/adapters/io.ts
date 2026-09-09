import { createReadStream } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';

import iconv from 'iconv-lite';

import {
  bytesLiteral,
  compressedInputError,
  decompressInput,
  isBufferedCompression,
  rejectBzip2Input,
} from '@adapters/io/compression';
import { decodeInputBuffer, isUtf8Encoding, normalizeDecodedInputBom } from '@adapters/io/encoding';
import type { ReadInputOptions } from '@adapters/io/types';
import { isNodeError } from '@helpers/node-errors';

export { decompressZstandardBuffer } from '@adapters/zstandard';

export type { ReadInputOptions } from '@adapters/io/types';

type StreamInputOptions = ReadInputOptions & { signal?: AbortSignal };

/**
 * Opens stdin or a file as raw byte chunks with transparent supported decompression.
 *
 * Buffered XZ/Zstandard inputs are emitted as one decoded chunk; gzip and plain
 * files retain streaming behavior.
 *
 * @param {string | undefined} pathOrDash - Filename, dash, or missing stdin selector.
 * @param {StreamInputOptions} options - Source providers, cwd, NUL-byte policy, and cancellation.
 * @returns {AsyncIterable<Uint8Array>} Input bytes after compression handling.
 * @throws {Error} When the source or compressed stream cannot be read.
 */
export async function* readRawInputStream(
  pathOrDash: string | undefined,
  options: StreamInputOptions,
): AsyncIterable<Uint8Array> {
  options.signal?.throwIfAborted();
  if (!pathOrDash || pathOrDash === '-') {
    yield* readRawStdinStream(options);
    return;
  }

  yield* readRawFileStream(pathOrDash, options);
}

async function* readRawStdinStream(options: StreamInputOptions): AsyncIterable<Uint8Array> {
  if (options.stdinBuffer !== undefined) {
    yield options.stdinBuffer;
    return;
  }
  if (options.stdin !== undefined) {
    yield Buffer.from(options.stdin);
    return;
  }
  if (options.readStdinStream) {
    yield* readOwnedInput(options.readStdinStream(), options.signal);
    return;
  }
  const buffered = await options.readStdinBuffer?.();
  yield buffered ?? Buffer.from((await options.readStdin?.()) ?? '');
}

async function* readOwnedInput(
  input: AsyncIterable<Uint8Array>,
  signal: AbortSignal | undefined,
): AsyncIterable<Uint8Array> {
  const iterator = input[Symbol.asyncIterator]();
  const completion = input instanceof Readable ? finished(input, { cleanup: true }) : undefined;
  const settled = completion?.catch(() => undefined);
  let cleanup: Promise<unknown> | undefined;
  const close = (): Promise<unknown> => {
    cleanup ??= Promise.resolve().then(async () => {
      if (input instanceof Readable) {
        const reason: unknown = signal?.aborted ? signal.reason : undefined;
        input.destroy(reason instanceof Error ? reason : undefined);
      }
      await iterator.return?.();
    });
    return cleanup;
  };
  const abort = (): void => {
    void close().catch(() => undefined);
  };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  let completed = false;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const next = await iterator.next();
      signal?.throwIfAborted();
      if (next.done) {
        completed = true;
        return;
      }
      yield next.value;
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    if (!completed) await close().catch(() => undefined);
    await settled;
  }
}

async function* readRawFileStream(
  pathOrDash: string,
  options: StreamInputOptions,
): AsyncIterable<Uint8Array> {
  rejectBzip2Input(pathOrDash);
  const path = isAbsolute(pathOrDash) ? pathOrDash : resolve(options.cwd, pathOrDash);
  try {
    if (isBufferedCompression(pathOrDash)) {
      const compressed = await readFileBuffer(path, pathOrDash);
      yield maybeStripNullBytes(await decompressInput(compressed, pathOrDash), options);
      return;
    }

    if (pathOrDash.endsWith('.gz')) {
      const prefix = await readFilePrefix(path, pathOrDash, 2);
      if (prefix.length === 0) {
        return;
      }
      if (prefix[0] !== 0x1f || prefix[1] !== 0x8b) {
        throw new Error(`BadGzipFile: Not a gzipped file (${bytesLiteral(prefix)})`);
      }
    }

    const source = createReadStream(path, { signal: options.signal });
    const decompressor = pathOrDash.endsWith('.gz') ? createGunzip() : undefined;
    const stream = decompressor ?? source;
    const completion = decompressor
      ? pipeline(source, decompressor)
      : finished(source, { cleanup: true });
    const settled = completion.catch(() => undefined);
    try {
      for await (const chunk of stream) {
        const buffer = Buffer.from(chunk as Uint8Array);
        yield maybeStripNullBytes(buffer, options);
      }
      await completion;
    } finally {
      source.destroy();
      stream.destroy();
      await settled;
    }
  } catch (error) {
    throw compressedInputError(error, pathOrDash);
  }
}

/**
 * Reads, decompresses, and decodes a complete text input.
 *
 * File inputs discard embedded NUL bytes; preloaded
 * stdin text preserves caller-owned content apart from encoding-specific BOM rules.
 *
 * @param {string | undefined} pathOrDash - Filename, dash, or missing stdin selector.
 * @param {ReadInputOptions} options - Source providers, cwd, and character encoding.
 * @returns {Promise<string>} Decoded input text.
 * @throws {Error} When reading, decompression, or strict decoding fails.
 */
export const readInput = async (
  pathOrDash: string | undefined,
  options: ReadInputOptions,
): Promise<string> => {
  const encoding = options.encoding ?? process.env.SIMPLE_CSV_TOOLS_ENCODING ?? 'utf-8-sig';
  if (
    (!pathOrDash || pathOrDash === '-') &&
    options.stdin !== undefined &&
    options.stdinBuffer === undefined
  ) {
    return normalizeDecodedInputBom(options.stdin, encoding);
  }

  let buffer = await readRawInputBuffer(pathOrDash, options);

  if (pathOrDash && pathOrDash !== '-') {
    buffer = await decompressInput(buffer, pathOrDash);
  }

  if (!isUtf8Encoding(encoding) && !iconv.encodingExists(encoding)) {
    throw unknownEncodingError(encoding);
  }

  let text = decodeInputBuffer(buffer, encoding);
  if (pathOrDash && pathOrDash !== '-') {
    text = text.replaceAll('\0', '');
  }

  return normalizeDecodedInputBom(text, encoding);
};

const unknownEncodingError = (encoding: string): Error => {
  return new Error(`LookupError: unknown encoding: ${encoding}`);
};

/**
 * Reads stdin or a file into one unmodified byte buffer.
 *
 * Compression is intentionally not decoded here so format-specific callers can
 * control when decompression occurs.
 *
 * @param {string | undefined} pathOrDash - Filename, dash, or missing stdin selector.
 * @param {ReadInputOptions} options - Source providers and working directory.
 * @returns {Promise<Buffer>} Complete source bytes.
 * @throws {Error} When the source is unsupported or unreadable.
 */
export const readRawInputBuffer = async (
  pathOrDash: string | undefined,
  options: ReadInputOptions,
): Promise<Buffer> => {
  if (!pathOrDash || pathOrDash === '-') {
    if (options.stdinBuffer !== undefined) {
      return options.stdinBuffer;
    }

    const stdinBuffer = await options.readStdinBuffer?.();
    if (stdinBuffer !== undefined) {
      return stdinBuffer;
    }

    return Buffer.from(options.stdin ?? (await options.readStdin?.()) ?? '', 'utf8');
  }

  rejectBzip2Input(pathOrDash);
  const path = isAbsolute(pathOrDash) ? pathOrDash : resolve(options.cwd, pathOrDash);
  return await readFileBuffer(path, pathOrDash);
};

/**
 * Reads a file and translates Node filesystem failures to Python-style diagnostics.
 *
 * @param {string} path - Resolved filesystem path.
 * @param {string} displayPath - User-facing path retained in error messages.
 * @returns {Promise<Buffer>} Complete file bytes.
 * @throws {Error} When the path is absent, a directory, or otherwise unreadable.
 */
export const readFileBuffer = async (path: string, displayPath: string): Promise<Buffer> => {
  try {
    return await readFile(path);
  } catch (error) {
    throw inputReadError(error, displayPath);
  }
};

const readFilePrefix = async (
  path: string,
  displayPath: string,
  length: number,
): Promise<Buffer> => {
  try {
    const handle = await open(path, 'r');
    try {
      const prefix = Buffer.alloc(length);
      const { bytesRead } = await handle.read(prefix, 0, length, 0);
      return prefix.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch (error) {
    throw inputReadError(error, displayPath);
  }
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

const stripNullBytes = (buffer: Buffer): Buffer => {
  return buffer.includes(0) ? Buffer.from(buffer.filter((byte) => byte !== 0)) : buffer;
};

const maybeStripNullBytes = (buffer: Buffer, options: ReadInputOptions): Buffer => {
  return options.stripNullBytes === false ? buffer : stripNullBytes(buffer);
};
