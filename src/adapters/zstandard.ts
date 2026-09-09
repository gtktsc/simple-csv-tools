import * as nodeZlib from 'node:zlib';

type NodeZstdDecompress = (
  input: Uint8Array,
  callback: (error: Error | null, output: Buffer) => void,
) => void;

const nodeZstdDecompress =
  (nodeZlib as unknown as { zstdDecompress?: NodeZstdDecompress }).zstdDecompress ?? null;

const loadZstandardDecoder = async (): Promise<typeof import('@mongodb-js/zstd').decompress> => {
  try {
    const { decompress } = await import('@mongodb-js/zstd');
    return decompress;
  } catch (error) {
    throw new Error(
      'ZstdError: Zstandard codec unavailable; reinstall @mongodb-js/zstd with install scripts enabled',
      { cause: error },
    );
  }
};

/**
 * Decompresses Zstandard bytes using Node's native codec or a lazy package fallback.
 *
 * The optional codec parameter supports deterministic boundary tests without
 * changing production codec selection.
 *
 * @param {Buffer} buffer - Complete Zstandard frame bytes.
 * @param {NodeZstdDecompress | null} builtIn - Native callback codec, or null to load fallback.
 * @returns {Promise<Buffer>} Decompressed payload bytes.
 * @throws {Error} When the codec is unavailable or the frame is invalid.
 */
export const decompressZstandardBuffer = async (
  buffer: Buffer,
  builtIn: NodeZstdDecompress | null = nodeZstdDecompress,
): Promise<Buffer> => {
  if (!builtIn) {
    const decompress = await loadZstandardDecoder();
    return await decompress(buffer);
  }
  return await new Promise<Buffer>((resolve, reject) => {
    builtIn(buffer, (error, output) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(output);
    });
  });
};
