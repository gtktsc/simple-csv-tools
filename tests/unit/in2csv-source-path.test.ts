import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.doUnmock('node:url');
  vi.resetModules();
});

describe('in2csv warning source paths', () => {
  it.each([
    ['/project/in2csv/dispatch.ts', '/project/in2csv.ts'],
    ['C:\\project\\in2csv\\dispatch.ts', 'C:\\project\\in2csv.ts'],
    ['C:\\project\\in2csv\\dispatch.js', 'C:\\project\\in2csv.js'],
    ['C:\\project\\dist\\chunk.js', 'C:\\project\\dist\\chunk.js'],
  ])('preserves the warning source contract for %s', async (source, expected) => {
    vi.doMock('node:url', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:url')>();
      return {
        ...actual,
        fileURLToPath: (...args: Parameters<typeof actual.fileURLToPath>) => {
          const path = actual.fileURLToPath(...args);
          return /in2csv[/\\]dispatch\.ts$/.test(path) ? source : path;
        },
      };
    });
    const { in2csvSourcePath } = await import('@cli/commands/in2csv/dispatch');

    expect(in2csvSourcePath).toBe(expected);
  });
});
