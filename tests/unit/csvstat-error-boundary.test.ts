import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@services/inference/typed');
});

describe('csvstat metric error boundary', () => {
  it('preserves unexpected duration validation failures', async () => {
    const failure = new Error('duration validator failed');
    vi.doMock('@services/inference/typed', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/inference/typed')>();
      return {
        ...actual,
        validateTimeDeltaMicroseconds: () => {
          throw failure;
        },
      };
    });
    const { columnStats } = await import('@cli/commands/csvstat/metrics');

    expect(() =>
      columnStats({
        columnId: 0,
        columnName: 'duration',
        columnType: 'timedelta',
        values: ['1:00'],
        options: {},
      }),
    ).toThrow(failure);
  });
});
