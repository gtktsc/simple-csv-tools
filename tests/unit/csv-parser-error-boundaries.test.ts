import { afterEach, describe, expect, it, vi } from 'vitest';

import { throwValue } from './test-values.js';

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('@services/parsing/csv-read-default');
  vi.doUnmock('@services/parsing/csv-field-size');
  vi.doUnmock('@services/inference/number-format');
});

describe('CSV parser dependency error boundaries', () => {
  it('preserves a non-CSV parser failure', async () => {
    vi.doMock('@services/parsing/csv-read-default', () => ({
      parseDefaultRecords: () => throwValue('parser sentinel'),
    }));
    const { parseCsvRecords } = await import('@services/parsing/csv-read');

    expect(() => parseCsvRecords('value\n')).toThrow('parser sentinel');
  });

  it('preserves a non-field-limit scanner failure', async () => {
    vi.doMock('@services/parsing/csv-field-size', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/parsing/csv-field-size')>();
      return {
        ...actual,
        enforceCsvFieldSizeLimit: () => throwValue('scanner sentinel'),
      };
    });
    const { parseCsvRecords } = await import('@services/parsing/csv-read');

    expect(() => parseCsvRecords('value\n', { maxfieldsize: 10 })).toThrow('scanner sentinel');
  });

  it('preserves a non-Error numeric conversion failure in quote-strings mode', async () => {
    vi.doMock('@services/inference/number-format', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@services/inference/number-format')>();
      return {
        ...actual,
        parseNumericFloat: () => throwValue('number sentinel'),
      };
    });
    const { parseQuoteStringsRecords } = await import('@services/parsing/csv-read-quote-strings');

    expect(() => parseQuoteStringsRecords('value\n', { quoting: 4 })).toThrow('number sentinel');
  });
});
