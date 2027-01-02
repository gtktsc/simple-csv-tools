import { describe, expect, it } from 'vitest';

import { closestText } from '@helpers/closest-text';

describe('closestText', () => {
  const options = ['--delimiter', '--tabs', '--zero', '--columns'];

  it.each([
    ['--delimeter', '--delimiter'],
    ['--tab', '--tabs'],
    ['--zeros', '--zero'],
    ['--colunms', '--columns'],
  ])('finds the option closest to %s', (text, expected) => {
    expect(closestText(text, options)).toBe(expected);
  });

  it('prefers the smaller distance', () => {
    expect(closestText('abcd', ['abxy', 'abcx', 'abcd1'])).toBe('abcx');
  });

  it('returns nothing for a word that is too different', () => {
    expect(closestText('--query', options)).toBeUndefined();
    expect(closestText('x', [])).toBeUndefined();
  });
});
