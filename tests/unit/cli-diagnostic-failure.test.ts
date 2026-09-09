import { setImmediate } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

const originalExitCode = process.exitCode;

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  process.exitCode = originalExitCode;
});

describe('final CLI diagnostics', () => {
  it.each(['linux', 'win32'] as const)(
    'waits for backpressure before completing the final diagnostic on %s',
    async (platform) => {
      vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
      const written: string[] = [];
      let notifyWritten!: () => void;
      const diagnosticWritten = new Promise<void>((resolve) => {
        notifyWritten = resolve;
      });
      vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
        written.push(String(chunk));
        notifyWritten();
        return false;
      });
      const { runCli } = await import('@cli/run');
      let settled = false;
      const running = runCli(() => {
        throw new Error('command failed');
      }, []).then(() => {
        settled = true;
      });

      try {
        await diagnosticWritten;
        await setImmediate();
        expect(settled).toBe(false);
      } finally {
        process.stderr.emit('drain');
        await running;
      }

      expect(written).toEqual(['command failed\n']);
      expect(process.exitCode).toBe(1);
    },
  );

  it('exits quietly when the final diagnostic hits a broken stderr pipe', async () => {
    const brokenPipe = Object.assign(new Error('closed stderr'), { code: 'EPIPE' });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw brokenPipe;
    });
    const { runCli } = await import('@cli/run');

    await expect(
      runCli(() => {
        throw new Error('command failed');
      }, []),
    ).resolves.toBeUndefined();

    expect(process.exitCode).toBe(0);
  });

  it('preserves other failures from the final diagnostic writer', async () => {
    const outputError = Object.assign(new Error('stderr failed'), { code: 'EIO' });
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {
      throw outputError;
    });
    const { runCli } = await import('@cli/run');

    await expect(
      runCli(() => {
        throw new Error('command failed');
      }, []),
    ).rejects.toBe(outputError);
  });
});
