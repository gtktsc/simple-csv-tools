import { describe, expect, it } from 'vitest';

import { csvjson, csvjsonStream } from '@cli/commands/csvjson';
import { collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

const context = (stdin: string) => ({ cwd: process.cwd(), env: {}, stdin });

describe('csvjsonStream edge behavior', () => {
  it('buffers inferred csvjson output', async () => {
    const argv = ['--stream', '-y', '0'];
    const input = context('duration\n2 hours\n');
    const [buffered, streamed] = await Promise.all([
      runCommand(csvjson, argv, input),
      collectCliStreamResult(csvjsonStream(argv, input)),
    ]);

    expect(streamed).toEqual(buffered);
  });

  it('buffers csvjson argument validation errors', async () => {
    const result = await collectCliStreamResult(
      csvjsonStream(['--stream', '--no-inference', '--key', 'a', '-y', '0'], context('a\n1\n')),
    );

    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('--key is only allowed with --stream');
  });

  it('streams a BOM and the first headerless row', async () => {
    const argv = ['--stream', '--no-inference', '--no-header-row', '--add-bom', '-y', '0'];
    const input = context('1,2\n3,4\n');
    const [buffered, streamed] = await Promise.all([
      runCommand(csvjson, argv, input),
      collectCliStreamResult(csvjsonStream(argv, input)),
    ]);

    expect(streamed).toEqual(buffered);
    expect(streamed.stdout.startsWith('\uFEFF')).toBe(true);
  });

  it('returns no records for empty input', async () => {
    const argv = ['--stream', '--no-inference', '--no-header-row', '-y', '0'];
    await expect(collectCliStreamResult(csvjsonStream(argv, context('')))).resolves.toEqual({
      exitCode: 0,
      stdout: '',
      stderr: '',
    });
  });

  it('propagates csvjson stream parser errors', async () => {
    await expect(
      collectCliStreamResult(
        csvjsonStream(
          ['--stream', '--no-inference', '--maxfieldsize', '1', '-y', '0'],
          context('a\nxx\n'),
        ),
      ),
    ).rejects.toThrow('FieldSizeLimitError');
  });
});
