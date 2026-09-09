import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { csvgrep, csvgrepStream, rethrowMatchFileReadError } from '@cli/commands/csvgrep';
import { type CliContext, collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

const context = (stdin: string, cwd = process.cwd()): CliContext => ({ cwd, env: {}, stdin });

const compareStream = async (args: string[], input: CliContext): Promise<void> => {
  const [buffered, streamed] = await Promise.all([
    runCommand(csvgrep, args, input),
    collectCliStreamResult(csvgrepStream(args, input)),
  ]);
  expect(streamed).toEqual(buffered);
};

describe('csvgrep matching matrix', () => {
  it('returns deterministic missing-column and missing-matcher errors', async () => {
    const columns = await runCommand(csvgrep, ['--add-bom', '-m', 'x'], { stdin: 'a\nx\n' });
    expect(columns).toMatchObject({ exitCode: 2, stdout: '\uFEFF' });
    expect(columns.stderr).toContain('You must specify at least one column');

    const matcher = await runCommand(csvgrep, ['--add-bom', '-c', 'a'], { stdin: 'a\nx\n' });
    expect(matcher).toMatchObject({ exitCode: 2, stdout: '\uFEFF' });
    expect(matcher.stderr).toContain('One of -r, -m or -f must be specified');
    await compareStream(['-m', 'x'], context('a\nx\n'));
  });

  it('preserves generic match-file read failures', () => {
    const error = Object.assign(new Error('read failed'), { code: 'EACCES' });
    expect(() => rethrowMatchFileReadError(error, 'matches.txt')).toThrow(error);
  });

  it('rejects names with headerless input and preserves BOM error stdout', async () => {
    const output = await runCommand(csvgrep, ['--names', '--no-header-row', '--add-bom'], {
      stdin: 'a,b\n',
    });
    expect(output.exitCode).toBe(1);
    expect(output.stdout).toBe('\uFEFF');
    expect(output.stderr).toContain('You cannot use --no-header-row');
    await expect(
      collectCliStreamResult(csvgrepStream(['--names', '--no-header-row'], context('a,b\n1,2\n'))),
    ).rejects.toThrow('You cannot use --no-header-row');
  });

  it('prints names and handles empty input', async () => {
    await compareStream(['--names', '--zero', '--add-bom'], context('a,b\n1,2\n'));
    const empty = await runCommand(csvgrep, ['-c', '1', '-m', 'x'], { stdin: '' });
    expect(empty).toEqual({ exitCode: 0, stdout: '\n', stderr: '' });
    await compareStream(['-c', '1', '-m', 'x'], context(''));
  });

  it('combines columns with any, all, and inverse matching', async () => {
    const input = 'a,b\nred,blue\nred,green\nyellow,blue\n';
    const all = await runCommand(csvgrep, ['-c', 'a,b', '-m', 'red'], { stdin: input });
    expect(all.stdout).toBe('a,b\n');

    const any = await runCommand(csvgrep, ['-c', 'a,b', '-m', 'red', '--any-match'], {
      stdin: input,
    });
    expect(any.stdout).toBe('a,b\nred,blue\nred,green\n');

    const inverse = await runCommand(
      csvgrep,
      ['-c', 'a,b', '-m', 'red', '--any-match', '--invert-match'],
      { stdin: input },
    );
    expect(inverse.stdout).toBe('a,b\nyellow,blue\n');
  });

  it('uses the final repeated matcher and supports an empty matcher', async () => {
    const input = 'value\none\ntwo\n';
    const repeated = await runCommand(csvgrep, ['-c', 'value', '-m', 'one', '-m', 'two'], {
      stdin: input,
    });
    expect(repeated.stdout).toBe('value\ntwo\n');

    const empty = await runCommand(csvgrep, ['-c', 'value', '-m', ''], { stdin: input });
    expect(empty.stdout).toBe(input);
  });

  it('matches native regular expressions without flags', async () => {
    const input = 'value\nAlpha\nalpha\nA1\n';
    const output = await runCommand(csvgrep, ['-c', 'value', '-r', '^A\\d$'], { stdin: input });
    expect(output.stdout).toBe('value\nA1\n');
  });

  it('reads relative match files with and without final newlines', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csvgrep-match-'));
    try {
      await writeFile(join(cwd, 'matches.txt'), 'red  \nblue\n');
      await writeFile(join(cwd, 'single.txt'), 'green');
      await writeFile(join(cwd, 'empty.txt'), '');
      const input = 'value\nred\nblue\ngreen\n';

      expect(
        (await runCommand(csvgrep, ['-c', 'value', '-f', 'matches.txt'], { cwd, stdin: input }))
          .stdout,
      ).toBe('value\nred\nblue\n');
      expect(
        (await runCommand(csvgrep, ['-c', 'value', '-f', 'single.txt'], { cwd, stdin: input }))
          .stdout,
      ).toBe('value\ngreen\n');
      expect(
        (await runCommand(csvgrep, ['-c', 'value', '-f', 'empty.txt'], { cwd, stdin: input }))
          .stdout,
      ).toBe('value\n');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('normalizes missing, directory, and invalid-UTF8 match files', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csvgrep-errors-'));
    try {
      await writeFile(join(cwd, 'invalid.txt'), Uint8Array.of(0xff));
      const missing = await runCommand(csvgrep, ['-c', 'value', '-f', 'missing.txt'], {
        cwd,
        stdin: 'value\na\n',
      });
      expect(missing.exitCode).toBe(2);
      expect(missing.stderr).toContain("can't open 'missing.txt': [Errno 2]");

      const directory = await runCommand(csvgrep, ['-c', 'value', '-f', cwd], {
        cwd,
        stdin: 'value\na\n',
      });
      expect(directory.exitCode).toBe(2);
      expect(directory.stderr).toContain('[Errno 21] Is a directory');

      const invalid = await runCommand(csvgrep, ['-c', 'value', '-f', 'invalid.txt'], {
        cwd,
        stdin: 'value\na\n',
      });
      expect(invalid.exitCode).toBe(1);
      expect(invalid.stderr).toContain('Your file is not "utf-8-sig" encoded');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('streams headerless records, line filters, and BOM output', async () => {
    await compareStream(
      ['--no-header-row', '--add-bom', '-c', '1', '-m', 'keep'],
      context('keep,1\ndrop,2\nkeep,3\n'),
    );
    await compareStream(
      ['--no-header-row', '--zero', '-c', '0', '-m', 'keep'],
      context('keep,1\ndrop,2\n'),
    );
    await compareStream(['--no-header-row', '-c', '1', '-m', 'keep'], context(''));
  });

  it('applies zero-based line-number offsets in buffered mode', async () => {
    const result = await runCommand(csvgrep, ['--linenumbers', '--zero', '-c', '0', '-m', 'keep'], {
      stdin: 'value\nkeep\ndrop\n',
    });
    expect(result.stdout).toContain('keep');
  });

  it('streams file input without stdin-mode normalization', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csvgrep-file-'));
    try {
      await writeFile(join(cwd, 'input.csv'), 'value\nkeep\ndrop\n');
      await compareStream(['-c', 'value', '-m', 'keep', 'input.csv'], context('', cwd));
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    ['legacy encoding', ['--encoding', 'latin1']],
    ['non-minimal quoting', ['--quoting', '2']],
    ['skip spaces', ['--skipinitialspace']],
    ['line numbers', ['--linenumbers']],
  ])('buffers $name while preserving output', async (_name, extra) => {
    await compareStream(
      [...extra, '-c', 'value', '-m', 'keep'],
      context('"value"\n"keep"\n"drop"\n'),
    );
  });
});
