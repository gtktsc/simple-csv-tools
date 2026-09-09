import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvstat } from '@cli/commands/csvstat';

import { runCommand } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('csvstat command matrix', () => {
  it('returns invocation validation failures before reading input', async () => {
    const result = await runCommand(csvstat, ['--mean', '--sum'], { stdin: 'value\n1\n' });
    expect(result).toMatchObject({ exitCode: 2, stdout: '' });
    expect(result.stderr).toContain('Only one operation argument');
  });

  it('prints names with one-based, zero-based, and BOM output', async () => {
    const one = await runCommand(csvstat, ['--names'], { stdin: 'a,b\n1,2\n' });
    expect(one).toEqual({ exitCode: 0, stdout: '  1: a\n  2: b\n', stderr: '' });
    const zero = await runCommand(csvstat, ['--names', '--zero', '--add-bom'], {
      stdin: 'a,b\n1,2\n',
    });
    expect(zero.stdout).toBe('\uFEFF  0: a\n  1: b\n');
  });

  it('rejects names for headerless data and preserves requested BOM', async () => {
    const result = await runCommand(csvstat, ['--names', '--no-header-row', '--add-bom'], {
      stdin: '1,2\n',
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('\uFEFF');
    expect(result.stderr).toContain('You cannot use --no-header-row');
    const withoutBom = await runCommand(csvstat, ['--names', '--no-header-row'], {
      stdin: '1,2\n',
    });
    expect(withoutBom.stdout).toBe('');
  });

  it('counts rows without type inference', async () => {
    expect(await runCommand(csvstat, ['--count'], { stdin: 'value\n1\n2\n' })).toEqual({
      exitCode: 0,
      stdout: '2\n',
      stderr: '',
    });
  });

  it('handles skipped stdin and file metadata through distinct sniffing paths', async () => {
    const stdin = await runCommand(csvstat, ['--skip-lines', '1', '--type'], {
      stdin: 'metadata\na,b\n1,2\n',
    });
    expect(stdin.stdout).toBe('  1. a: Boolean\n  2. b: Number\n');

    const directory = await mkdtemp(join(tmpdir(), 'csvstat-command-'));
    directories.push(directory);
    const path = join(directory, 'input.csv');
    await writeFile(path, 'metadata\na,b\n1,2\n');
    const file = await runCommand(csvstat, ['--skip-lines', '1', '--type', path], {
      cwd: directory,
    });
    expect(file.stdout).toBe('  1. a: Boolean\n  2. b: Number\n');
  });

  it('uses default headers and text types for headerless no-inference data', async () => {
    const result = await runCommand(csvstat, ['--no-header-row', '--no-inference', '--type'], {
      stdin: '1,2\n3,4\n',
    });
    expect(result).toEqual({
      exitCode: 0,
      stdout: '  1. a: Text\n  2. b: Text\n',
      stderr: '',
    });
  });

  it('passes missing trailing cells into column statistics', async () => {
    const result = await runCommand(csvstat, ['--nulls', '--no-inference'], {
      stdin: 'a,b\n1,2\n3\n',
    });
    expect(result).toMatchObject({
      exitCode: 0,
      stdout: '  1. a: False\n  2. b: True\n',
    });
  });

  it('maps ragged-row errors and emits only the requested BOM', async () => {
    const result = await runCommand(csvstat, ['--add-bom'], { stdin: 'a\n1,extra\n' });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('\uFEFF');
    expect(result.stderr).toContain('Row 0 has 2 values, but Table only has 1 columns');
  });

  it('renders JSON, CSV, scalar, and full text result branches', async () => {
    const stdin = 'value\n1\n2\n';
    expect((await runCommand(csvstat, ['--json'], { stdin })).stdout).toContain(
      '"column_name": "value"',
    );
    expect((await runCommand(csvstat, ['--csv'], { stdin })).stdout).toContain(
      'column_id,column_name,type',
    );
    expect((await runCommand(csvstat, ['--mean'], { stdin })).stdout).toBe('1.5\n');
    expect((await runCommand(csvstat, [], { stdin })).stdout).toContain('Row count: 2');
  });
});
