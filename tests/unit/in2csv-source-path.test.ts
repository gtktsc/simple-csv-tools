import { describe, expect, it } from 'vitest';

import { in2csv } from '../../src/api/commands.js';
import { runWithStdin } from '../helpers/run-command.js';

describe('in2csv warnings', () => {
  it.each([
    ['json', '[{}]', 'the JSON records have no keys, so the output has no columns.'],
    ['csv', ',b\n1,2\n', 'column 1 has no name; it is called "a" in the output.'],
  ])('names the program instead of a source file for %s', async (format, input, message) => {
    const result = await runWithStdin(in2csv, ['-f', format], input);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe(`simple-csv-tools: warning: ${message}\n`);
  });
});
