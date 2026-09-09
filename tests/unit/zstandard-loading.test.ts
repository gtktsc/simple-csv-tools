import { describe, expect, it, vi } from 'vitest';

vi.mock('@mongodb-js/zstd', () => {
  throw new Error('native binding unavailable');
});

describe('Zstandard dependency loading', () => {
  it('does not load the native codec when the I/O module is imported', async () => {
    const io = await import('@adapters/io');

    expect(typeof io.readInput).toBe('function');
  });

  it('reports an actionable error when Zstandard input needs the unavailable codec', async () => {
    const { decompressZstandardBuffer } = await import('@adapters/io');

    await expect(decompressZstandardBuffer(Buffer.from('compressed'), null)).rejects.toThrow(
      'ZstdError: Zstandard codec unavailable; reinstall @mongodb-js/zstd with install scripts enabled',
    );
  });
});
