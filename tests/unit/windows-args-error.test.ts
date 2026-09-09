import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('node:fs/promises');
});

describe('Windows argv glob errors', () => {
  it('keeps a glob unchanged when the filesystem iterator fails', async () => {
    vi.doMock('node:fs/promises', () => ({
      glob: () => {
        throw new Error('glob failed');
      },
    }));
    const { expandWindowsArguments } = await import('@cli/windows-args');

    await expect(expandWindowsArguments(['*.csv'], { cwd: '/tmp', env: {} })).resolves.toEqual([
      '*.csv',
    ]);
  });
});
