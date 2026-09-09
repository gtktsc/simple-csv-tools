import { afterEach, describe, expect, it, vi } from 'vitest';

import { throwValue } from './test-values.js';

const context = { cwd: process.cwd(), env: {}, stdin: 'a\n1\n' };

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@services/parsing/csv');
  vi.doUnmock('@services/cleanup');
  vi.doUnmock('@cli/commands/csvsql-args');
  vi.doUnmock('@cli/commands/csvsql/schema');
});

describe('command dependency error boundaries', () => {
  it('preserves non-CSV parse failures in csvcut and csvformat', async () => {
    const failure = new Error('parser dependency failed');
    vi.doMock('@services/parsing/csv', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/parsing/csv')>();
      return {
        ...actual,
        parseCsv: () => {
          throw failure;
        },
      };
    });
    const [{ csvcut }, { csvformat }] = await Promise.all([
      import('@cli/commands/csvcut'),
      import('@cli/commands/csvformat'),
    ]);

    await expect(csvcut([], context)).rejects.toBe(failure);
    await expect(csvformat([], context)).rejects.toBe(failure);
  });

  it('preserves generic writer failures after parsing', async () => {
    const cutFailure = new Error('cut writer failed');
    vi.doMock('@services/parsing/csv', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/parsing/csv')>();
      return {
        ...actual,
        stringifyCsv: () => {
          throw cutFailure;
        },
      };
    });
    const { csvcut } = await import('@cli/commands/csvcut');
    await expect(csvcut([], context)).rejects.toBe(cutFailure);

    vi.resetModules();
    const formatFailure = new Error('format writer failed');
    const stringifyCsv = vi
      .fn()
      .mockReturnValueOnce('')
      .mockImplementation(() => {
        throw formatFailure;
      });
    vi.doMock('@services/parsing/csv', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/parsing/csv')>();
      return { ...actual, stringifyCsv };
    });
    const { csvformat } = await import('@cli/commands/csvformat');
    await expect(csvformat([], context)).rejects.toBe(formatFailure);
  });

  it('preserves a non-CSV verification failure in raw csvjson', async () => {
    vi.doMock('@services/parsing/csv', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/parsing/csv')>();
      return { ...actual, parseCsv: () => throwValue('verification sentinel') };
    });
    const { rawCsvjsonResult } = await import('@cli/commands/csvjson/raw');

    const result = rawCsvjsonResult(
      '"a"\n1\n',
      { delimiter: ',', quoting: 2 },
      { _: [] },
      [],
      context,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('verification sentinel');
  });

  it('preserves unexpected cleanup iterator failures', async () => {
    const failure = new Error('cleanup dependency failed');
    vi.doMock('@services/cleanup', () => ({
      RowChecker: class {
        columnNames = ['a'];
        errors = [];

        *checkedRows(): Generator<string[]> {
          yield* [];
          throw failure;
        }
      },
    }));
    const { csvclean } = await import('@cli/commands/csvclean');

    await expect(csvclean(['--length-mismatch'], context)).rejects.toBe(failure);
  });

  it('normalizes non-Error failures inside schema-aware csvsql execution', async () => {
    const parseCsvsqlArgs = vi
      .fn()
      .mockResolvedValueOnce({ _: [], sqlDelimiter: ';', minColLen: 1, colLenMultiplier: 1 })
      .mockImplementationOnce(() => throwValue('csvsql sentinel'));
    vi.doMock('@cli/commands/csvsql-args', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@cli/commands/csvsql-args')>();
      return { ...actual, parseCsvsqlArgs };
    });
    vi.doMock('@cli/commands/csvsql/schema', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@cli/commands/csvsql/schema')>();
      return {
        ...actual,
        createSchemaSqlState: vi.fn().mockResolvedValue({
          options: { onInvalid: 'fail' },
          counters: { read: 0, accepted: 0, rejected: 0 },
          rowOrigins: new Map(),
          rejectWriter: { discard: vi.fn().mockRejectedValue(new Error('cleanup failed')) },
        }),
      };
    });
    const { csvsql } = await import('@cli/commands/csvsql');

    await expect(csvsql(['--infer-schema'], context)).rejects.toMatchObject({
      message: 'csvsql sentinel\nrecords: read=0 accepted=0 rejected=0',
      exitCode: 1,
    });
  });
});
