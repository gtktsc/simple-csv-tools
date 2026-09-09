import { describe, expect, it } from 'vitest';

import { examples, renderExamples } from '../../src/examples/index.js';

describe('runnable examples', () => {
  it('keeps example titles unique', () => {
    const titles = examples.map(({ title }) => title);

    expect(new Set(titles).size).toBe(titles.length);
  });

  it('renders verified API, dictionary, command, and streaming output', async () => {
    await expect(renderExamples()).resolves.toBe(`CSV rows: filter and write
name,score
Grace,12

Dictionary rows
Ada: 10
Grace: 12

Command handler: csvcut
name
Ada
Grace

Streaming rows
["name","score"]
["Ada","10"]
["Grace","12"]
`);
  });
});
