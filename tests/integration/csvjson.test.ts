import { describe, expect, it } from 'vitest';

import { csvjson } from '@cli/commands/csvjson';

import { fixturePath, runCommand } from '../helpers/run-command.js';

describe('csvjson', () => {
  it('writes inferred JSON arrays', async () => {
    const result = await runCommand(csvjson, [fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('[{"a": true, "b": 2.0, "c": 3.0}]');
  });

  it('can disable inference', async () => {
    const result = await runCommand(csvjson, ['--no-inference', fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('[{"a": "1", "b": "2", "c": "3"}]');
  });

  it('keys output by a column', async () => {
    const result = await runCommand(csvjson, ['-k', 'a', fixturePath('dummy.csv')]);
    expect(result.stdout).toBe('{"True": {"a": true, "b": 2.0, "c": 3.0}}');
  });

  it('streams TSV records', async () => {
    const result = await runCommand(csvjson, [
      '--stream',
      '--no-inference',
      '-y',
      '0',
      '-t',
      fixturePath('dummy.tsv'),
    ]);
    expect(result.stdout).toBe('{"a": "1", "b": "2", "c": "3"}\n');
  });
});
