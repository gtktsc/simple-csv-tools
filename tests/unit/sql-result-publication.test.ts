import { describe, expect, it, vi } from 'vitest';

import { publishSqlResultSet, type StagedSqlResult } from '@cli/sql-result-publication';

const result = (name: string): StagedSqlResult => ({
  stdout: false,
  staged: { path: `${name}.csv`, temporaryPath: `.${name}.tmp`, force: false },
  entry: { status: 'staged' },
});

describe('SQL result-set publication', () => {
  it('keeps published files, marks the failed rename, and discards every later temp', async () => {
    const results = ['first', 'second', 'third', 'fourth'].map(result);
    const published: string[] = [];
    const discarded: string[] = [];
    const publish = vi.fn(async (staged: StagedSqlResult['staged']) => {
      published.push(staged.path);
      if (staged.path === 'third.csv') throw new Error('rename failed');
    });
    const discard = vi.fn(async (staged: StagedSqlResult['staged']) => {
      discarded.push(staged.path);
      if (staged.path === 'third.csv') throw new Error('discard failed');
    });

    await expect(publishSqlResultSet(results, { publish, discard })).resolves.toBe(true);

    expect(results.map(({ entry }) => entry.status)).toEqual([
      'published',
      'published',
      'publish_failed',
      'not_published',
    ]);
    expect(results[2]?.entry.error).toBe('rename failed');
    expect(published).toEqual(['first.csv', 'second.csv', 'third.csv']);
    expect(discarded).toEqual(['third.csv', 'fourth.csv']);
  });
});
