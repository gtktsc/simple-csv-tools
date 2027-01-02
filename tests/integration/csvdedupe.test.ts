import { describe, expect, it } from 'vitest';

import { csvdedupe, csvdedupeStream } from '../../src/api/commands.js';
import { runWithStdin } from '../helpers/run-command.js';

const ROWS = 'id,name\n1,a\n2,b\n1,c\n1,a\n';

describe.each([
  ['buffered', csvdedupe],
  ['streaming', csvdedupeStream],
])('csvdedupe (%s)', (_path, handler) => {
  it.each([
    ['whole rows', [], 'id,name\n1,a\n2,b\n1,c\n'],
    ['the first row per key', ['-c', 'id'], 'id,name\n1,a\n2,b\n'],
    ['the last row per key', ['-c', 'id', '--keep', 'last'], 'id,name\n2,b\n1,a\n'],
    [
      'the last of repeated options',
      ['-c', 'name', '-c', 'id', '--keep', 'first', '--keep=last'],
      'id,name\n2,b\n1,a\n',
    ],
    ['two key columns', ['-c', '1,name'], 'id,name\n1,a\n2,b\n1,c\n'],
    ['zero-based columns', ['--zero', '-c', '0'], 'id,name\n1,a\n2,b\n'],
    ['a byte order mark', ['-c', 'id', '--add-bom'], '\uFEFFid,name\n1,a\n2,b\n'],
  ])('keeps %s', async (_title, args, stdout) => {
    expect(await runWithStdin(handler, args, ROWS)).toEqual({ exitCode: 0, stderr: '', stdout });
  });

  it('treats the first record as data without a header row', async () => {
    const result = await runWithStdin(handler, ['-H', '-c', 'a'], '1,a\n2,b\n1,c\n');
    expect(result.stdout).toBe('a,b\n1,a\n2,b\n');
  });

  it('treats a missing cell as an empty cell', async () => {
    const result = await runWithStdin(handler, [], 'id,name\n2\n2,\n');
    expect(result.stdout).toBe('id,name\n2\n');
  });

  it('does not mix up keys that only look the same when joined', async () => {
    const input = 'a,b\n"x,y",z\nx,"y,z"\n';
    expect((await runWithStdin(handler, [], input)).stdout).toBe(input);
  });

  it.each([
    ['a legacy encoding', ['-e', 'latin-1', '-c', 'id']],
    ['spaces after delimiters', ['-S', '-c', 'id']],
  ])('reads %s', async (_title, args) => {
    expect((await runWithStdin(handler, args, ROWS)).stdout).toBe('id,name\n1,a\n2,b\n');
  });

  it('reads headerless input that it cannot stream', async () => {
    const result = await runWithStdin(handler, ['-H', '-S', '-c', '1'], '1, a\n1, b\n');
    expect(result.stdout).toBe('a,b\n1,a\n');
  });

  it('reads standard input for a dash', async () => {
    expect((await runWithStdin(handler, ['-c', 'id', '-'], ROWS)).stdout).toBe(
      'id,name\n1,a\n2,b\n',
    );
  });

  it('writes nothing for empty input', async () => {
    expect(await runWithStdin(handler, [], '')).toEqual({ exitCode: 0, stderr: '', stdout: '' });
  });

  it('reports an unknown column', async () => {
    const result = await runWithStdin(handler, ['-c', 'nope'], ROWS);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Column 'nope' is invalid.");
  });

  it('rejects options of other commands', async () => {
    const result = await runWithStdin(handler, ['-l', '-n', '-x'], ROWS);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain('unrecognized arguments: -l -n -x');
  });

  it('rejects another --keep value', async () => {
    const result = await runWithStdin(handler, ['--keep', 'middle'], ROWS);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("argument --keep: invalid choice: 'middle'");
  });
});
