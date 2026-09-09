import { describe, expect, it } from 'vitest';

import { csvjson, csvjsonStream } from '@cli/commands/csvjson';
import { collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

describe('csvjsonStream', () => {
  it('matches buffered NDJSON output in no-inference mode', async () => {
    const argv = ['--stream', '--no-inference', '-y', '0'];
    const context = { cwd: process.cwd(), env: {}, stdin: 'a,b\n1,2\n3,\n' };
    const [buffered, streamed] = await Promise.all([
      runCommand(csvjson, argv, context),
      collectCliStreamResult(csvjsonStream(argv, context)),
    ]);
    expect(streamed).toEqual(buffered);
  });

  it('uses raw duplicate headers without Typed normalization', async () => {
    const argv = ['--stream', '--no-inference', '-y', '0'];
    const context = { cwd: process.cwd(), env: {}, stdin: 'x,x\n1,2\n' };
    const [buffered, streamed] = await Promise.all([
      runCommand(csvjson, argv, context),
      collectCliStreamResult(csvjsonStream(argv, context)),
    ]);

    expect(streamed).toEqual(buffered);
    expect(streamed.stdout).toBe('{"x": "2"}\n');
    expect(streamed.stderr).toBe('');
  });
});
