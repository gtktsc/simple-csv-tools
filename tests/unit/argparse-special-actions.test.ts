import { describe, expect, it } from 'vitest';

import { detectArgparseSpecialAction } from '@cli/commands/helpers';

describe('argparse special-action detection', () => {
  it.each(['--version', '--help'])('lets a missing option value fail before %s', (action) => {
    expect(detectArgparseSpecialAction('csvcut', ['-d', action])).toBeUndefined();
  });

  it('does not reinterpret an attached value as a help cluster', () => {
    expect(detectArgparseSpecialAction('csvcut', ['-Kh'])).toBeUndefined();
  });

  it('still recognizes abbreviations and boolean clusters', () => {
    expect(detectArgparseSpecialAction('csvcut', ['--vers'])).toBe('version');
    expect(detectArgparseSpecialAction('csvcut', ['-hv'])).toBe('help');
  });

  it('stops option parsing at the boundary', () => {
    expect(detectArgparseSpecialAction('csvcut', ['--', '--help'])).toBeUndefined();
  });
});
