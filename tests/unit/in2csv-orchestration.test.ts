import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@cli/commands/in2csv/args');
  vi.doUnmock('@cli/commands/in2csv/dispatch');
});

describe('in2csv command orchestration', () => {
  it('rejects a validated future format without a conversion handler', async () => {
    vi.doMock('@cli/commands/in2csv/args', () => ({
      parseIn2csvArgs: vi.fn().mockResolvedValue({ _: [], format: 'future' }),
    }));
    vi.doMock('@cli/commands/in2csv/dispatch', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@cli/commands/in2csv/dispatch')>();
      return {
        ...actual,
        SUPPORTED_FORMATS: new Set([...actual.SUPPORTED_FORMATS, 'future']),
      };
    });
    const { in2csv } = await import('@cli/commands/in2csv/command');

    await expect(
      in2csv([], { cwd: process.cwd(), env: {}, stdin: 'value\n1\n' }),
    ).rejects.toMatchObject({ message: 'Unsupported input format: future', exitCode: 2 });
  });
});
