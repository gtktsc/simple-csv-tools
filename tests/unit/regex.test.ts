import { describe, expect, it } from 'vitest';

import { compileJavaScriptRegex } from '@helpers/regex';

const expectSearch = (
  pattern: string,
  matches: readonly string[],
  misses: readonly string[] = [],
): void => {
  const regex = compileJavaScriptRegex(pattern);
  for (const value of matches) {
    expect(
      regex.test(value),
      `${JSON.stringify(pattern)} should match ${JSON.stringify(value)}`,
    ).toBe(true);
  }
  for (const value of misses) {
    expect(
      regex.test(value),
      `${JSON.stringify(pattern)} should not match ${JSON.stringify(value)}`,
    ).toBe(false);
  }
};

describe('compileJavaScriptRegex', () => {
  it('matches using native JavaScript syntax', () => {
    expectSearch('^alice$', ['alice'], ['ALICE', 'alice!']);
    expectSearch('^a.c$', ['abc', 'a c'], ['a\nc']);
  });

  it('compiles without implicit flags', () => {
    expectSearch('^beta$', [], ['alpha\nbeta\ngamma']);
    expectSearch('é', ['café'], ['CAFE']);
  });

  it('uses JavaScript ASCII word classes', () => {
    expectSearch('^\\w+$', ['abc_19'], ['á', '東京']);
    expectSearch('^\\W+$', ['á', '東京', '!'], ['abc_19']);
  });

  it('uses JavaScript decimal classes', () => {
    expectSearch('^\\d+$', ['123'], ['١٢٣']);
    expectSearch('^\\D+$', ['١٢٣', 'abc'], ['123']);
  });

  it('uses JavaScript whitespace classes', () => {
    expectSearch('^\\s+$', ['\u00a0', ' \t\n'], ['abc']);
    expectSearch('^\\S+$', ['abc'], ['\u00a0']);
  });

  it('keeps character-class escapes native', () => {
    expectSearch('^[\\w-]+$', ['abc-19'], ['á']);
    expectSearch('^[\\b]$', ['\b'], ['b']);
  });

  it('supports JavaScript named groups', () => {
    expectSearch('^(?<word>captured)$', ['captured'], ['other']);
  });

  it('supports native lookahead and lookbehind', () => {
    expectSearch('(?<=prefix)value(?=suffix)', ['prefixvaluesuffix'], ['valuesuffix']);
  });

  it('accepts escapes JavaScript treats as identity escapes', () => {
    expectSearch('\\Avalue', ['Avalue'], ['value']);
    expectSearch('value\\Z', ['valueZ'], ['value']);
  });

  it('does not translate Python inline flags', () => {
    expect(() => compileJavaScriptRegex('(?i)^alice$')).toThrow(
      'PatternError: invalid JavaScript regular expression: "(?i)^alice$"',
    );
  });

  it('rejects Python conditional groups', () => {
    expect(() => compileJavaScriptRegex('^(a)?(?(1)b|c)$')).toThrow(
      'PatternError: invalid JavaScript regular expression: "^(a)?(?(1)b|c)$"',
    );
  });

  it('normalizes native compilation failures and retains their cause', () => {
    let caught: unknown;
    try {
      compileJavaScriptRegex('(');
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(Error);
    expect(caught instanceof Error && caught.cause).toBeInstanceOf(SyntaxError);
    expect((caught as Error).message).toBe(
      'PatternError: invalid JavaScript regular expression: "("',
    );
  });

  it('quotes and escapes malformed patterns deterministically', () => {
    expect(() => compileJavaScriptRegex('value\\')).toThrow(
      'PatternError: invalid JavaScript regular expression: "value\\\\"',
    );
    expect(() => compileJavaScriptRegex('"(')).toThrow(
      `PatternError: invalid JavaScript regular expression: ${JSON.stringify('"(')}`,
    );
  });
});
