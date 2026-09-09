import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { csvcut, csvcutStream } from '@cli/commands/csvcut';
import { RequiredHeaderError } from '@cli/errors';
import { type CliContext, collectCliStreamResult } from '@cli/run';

import { fixturePath, runCommand } from '../helpers/run-command.js';

const context = (stdin: string): CliContext => ({ cwd: process.cwd(), env: {}, stdin });

const expectStreamMatchesBuffered = async (argv: string[], input: CliContext): Promise<void> => {
  const [buffered, streamed] = await Promise.all([
    runCommand(csvcut, argv, input),
    collectCliStreamResult(csvcutStream(argv, input)),
  ]);
  expect(streamed).toEqual(buffered);
};

describe('csvcutStream edge behavior', () => {
  it('buffers legacy encodings with raw decoded values', async () => {
    const input = {
      cwd: process.cwd(),
      env: {},
      stdinBuffer: Buffer.from('name,value\nAndré,1\n', 'latin1'),
    };
    await expectStreamMatchesBuffered(['--encoding', 'latin1', '-c', 'name'], input);
  });

  it('buffers first-record field-size errors without stdout', async () => {
    const input = {
      cwd: process.cwd(),
      env: {},
      stdinBuffer: Buffer.from('oversized\n', 'latin1'),
    };
    await expectStreamMatchesBuffered(['--encoding', 'latin1', '--maxfieldsize', '1'], input);
  });

  it('buffers BOM-prefixed selection errors and diagnostics', async () => {
    await expectStreamMatchesBuffered(
      ['--encoding', 'latin1', '--add-bom', '-c', 'missing'],
      context('name,value\nAlice,1\n'),
    );
  });

  it('buffers empty legacy-encoded input without chunks', async () => {
    await expectStreamMatchesBuffered(['--encoding', 'latin1'], {
      cwd: process.cwd(),
      env: {},
      stdinBuffer: Buffer.alloc(0),
    });
  });

  it('rejects names with headerless input during preparation', async () => {
    await expect(
      collectCliStreamResult(csvcutStream(['--names', '--no-header-row'], context('a,b\n1,2\n'))),
    ).rejects.toThrow(RequiredHeaderError);

    const buffered = await runCommand(csvcut, ['--names', '--no-header-row'], {
      stdin: 'a,b\n1,2\n',
    });
    expect(buffered.stdout).toBe('');

    const withBom = await runCommand(csvcut, ['--names', '--no-header-row', '--add-bom'], {
      stdin: 'a,b\n1,2\n',
    });
    expect(withBom.stdout).toBe('\uFEFF');
    await expect(
      collectCliStreamResult(
        csvcutStream(['--names', '--no-header-row', '--add-bom'], context('a,b\n1,2\n')),
      ),
    ).rejects.toThrow(RequiredHeaderError);
  });

  it('streams BOM-prefixed zero-based names from a file', async () => {
    await expectStreamMatchesBuffered(
      ['--encoding', 'utf8', '--add-bom', '--names', '--zero', fixturePath('dummy.csv')],
      context(''),
    );
  });

  it('universal-normalizes escaped CRLF from files before parsing', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'csvcut-stream-crlf-'));
    try {
      await writeFile(join(cwd, 'input.csv'), 'h,k\r\n"a\\\r\nb",z\r\n');
      const result = await collectCliStreamResult(
        csvcutStream(['-p', '\\', '-z', '3', '-c', '1', 'input.csv'], { cwd, env: {} }),
      );

      expect(result).toEqual({ exitCode: 0, stdout: 'h\n"a\nb"\n', stderr: '' });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('streams explicit stdin with headerless selection, exclusion, deletion, and line numbers', async () => {
    await expectStreamMatchesBuffered(
      ['--no-header-row', '--linenumbers', '--delete-empty-rows', '-c', '1,2', '-C', '2', '-'],
      context(',x\n,y\n0,z\n'),
    );
  });

  it('streams a retained first headerless row without line numbers', async () => {
    await expectStreamMatchesBuffered(
      ['--no-header-row', '--delete-empty-rows', '-c', '1'],
      context('1,x\n,y\n'),
    );
  });

  it.each([
    { name: 'header mode', args: [] },
    { name: 'headerless mode', args: ['--no-header-row'] },
  ])('streams empty input in $name', async ({ args }) => {
    await expectStreamMatchesBuffered(args, context(''));
  });

  it('propagates bare-CR parser errors after the streamed header', async () => {
    const result = csvcutStream([], context('a\n1\r2'));
    const iterator = result.stdout[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toMatchObject({ done: false });
    await expect(iterator.next()).rejects.toThrow('new-line character seen in unquoted field');
  });

  it('preserves parsed records before a buffered parse failure', async () => {
    const result = await runCommand(
      csvcut,
      ['--encoding', 'latin1', '--maxfieldsize', '3', '-c', 'a'],
      { stdin: 'a\nok\ntoolong\n' },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('a\nok\n');
  });

  it('preserves BOM output for selection errors', async () => {
    const result = await runCommand(csvcut, ['--add-bom', '-c', 'missing'], {
      stdin: 'a\n1\n',
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout.startsWith('\uFEFF')).toBe(true);
  });

  it('preserves escaped stdin CRLF until field-size enforcement', async () => {
    const result = csvcutStream(
      ['-p', '\\', '-z', '3', '-c', '1'],
      context('h,k\r\n"a\\\r\nb",z\r\n'),
    );
    const iterator = result.stdout[Symbol.asyncIterator]();

    await expect(iterator.next()).resolves.toMatchObject({ value: 'h\n', done: false });
    await expect(iterator.next()).rejects.toThrow(
      'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 3.',
    );
  });

  it('preserves a BOM for buffered bare-CR parse failures', async () => {
    const result = await runCommand(csvcut, ['--add-bom'], { stdin: 'a\n1\r2' });
    expect(result.exitCode).toBe(1);
    expect(result.stdout.startsWith('\uFEFF')).toBe(true);
    const withoutBom = await runCommand(csvcut, [], { stdin: 'a\n1\r2' });
    expect(withoutBom).toMatchObject({ exitCode: 1, stdout: 'a\n' });
  });
});
