import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvlook } from '@cli/commands/csvlook';

import { runCommand } from '../helpers/run-command.js';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

describe('csvlook behavior matrix', () => {
  it('formats empty input and optional BOM', async () => {
    expect(await runCommand(csvlook, [], { stdin: '' })).toMatchObject({
      exitCode: 0,
      stdout: '||\n|  |\n',
    });
    expect((await runCommand(csvlook, ['--add-bom'], { stdin: '' })).stdout).toBe(
      '\uFEFF||\n|  |\n',
    );
  });

  it('limits rows and columns, truncates Unicode cells, and disables inference', async () => {
    const result = await runCommand(
      csvlook,
      ['--max-rows', '1', '--max-columns', '1', '--max-column-width', '4', '--no-inference'],
      { stdin: 'long-header,value\n😀😀😀😀😀,10\nsecond,20\n' },
    );

    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('| l... | ... |');
    expect(result.stdout).toContain('| 😀... | ... |');
    expect(result.stdout).not.toContain('second');
  });

  it('numbers rows and renders embedded newlines visibly', async () => {
    const result = await runCommand(csvlook, ['--linenumbers', '--no-inference'], {
      stdin: 'name,note\na,"first\nsecond"\n',
    });

    expect(result.stdout).toContain('| line_numbers | name | note');
    expect(result.stdout).toContain('first↵second');
  });

  it('formats grouped decimals with half-even rounding and ellipsis', async () => {
    const result = await runCommand(csvlook, ['--max-precision', '2'], {
      stdin: 'value\n1234.565\n1234.555\n-999.995\n0.000\n',
    });

    expect(result.stdout).toContain('1,234.56…');
    expect(result.stdout).toContain('-1,000.00…');
    expect(result.stdout).toContain('0.00…');
  });

  it('supports zero precision, carry rounding, and suppressed ellipsis', async () => {
    const result = await runCommand(csvlook, ['--max-precision', '0', '--no-number-ellipsis'], {
      stdin: 'value\n999.9\n2.5\n3.5\n',
    });

    expect(result.stdout).toContain('1,000');
    expect(result.stdout).toContain('|     2 |');
    expect(result.stdout).toContain('|     4 |');
    expect(result.stdout).not.toContain('…');
  });

  it('renders null numeric cells and exact decimal padding', async () => {
    const result = await runCommand(csvlook, ['--null-value', 'NA', '--max-precision', '3'], {
      stdin: 'value\n1.2\n2.345\nNA\n',
    });

    expect(result.stdout).toContain('1.200');
    expect(result.exitCode).toBe(0);

    const special = await runCommand(csvlook, [], { stdin: 'value\nInfinity\n-Infinity\n' });
    expect(special.stdout).toContain('Infinity');
  });

  it('reports ragged rows while preserving BOM-only stdout', async () => {
    const result = await runCommand(csvlook, ['--add-bom'], { stdin: 'a\n1,extra\n' });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('\uFEFF');
    expect(result.stderr).toContain('Row 0 has 2 values, but Table only has 1 columns');

    const withoutBom = await runCommand(csvlook, [], { stdin: 'a\n1,extra\n' });
    expect(withoutBom.stdout).toBe('');
  });

  it('truncates below the ellipsis width without negative slicing', async () => {
    const result = await runCommand(csvlook, ['--max-column-width', '2', '--no-inference'], {
      stdin: 'header\nvalue\n',
    });
    expect(result.stdout).toContain('...');
  });

  it('normalizes duplicate and empty headers', async () => {
    const result = await runCommand(csvlook, ['--no-inference'], {
      stdin: 'name,name,\na,b,c\n',
    });

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toContain('column name "name" is repeated');
    expect(result.stderr).toContain('column 3 has no name');
    expect(result.stdout).toContain('name_2');
  });

  it('handles skipped stdin metadata and skipped file metadata', async () => {
    const stdinResult = await runCommand(csvlook, ['--skip-lines', '1'], {
      stdin: 'metadata\na,b\n1,2\n',
    });
    expect(stdinResult.stdout).toContain('a | b |');

    const directory = await mkdtemp(join(tmpdir(), 'csvlook-matrix-'));
    directories.push(directory);
    const path = join(directory, 'input.csv');
    await writeFile(path, 'metadata\na,b\n1,2\n');
    const fileResult = await runCommand(csvlook, ['--skip-lines', '1', path], { cwd: directory });
    expect(fileResult.stdout).toContain('a | b |');
    expect(fileResult.stderr).toBe('');

    const shortSniff = await runCommand(csvlook, ['--skip-lines', '1', '--snifflimit', '5', path], {
      cwd: directory,
    });
    expect(shortSniff.stdout).toContain('a | b |');
    expect(shortSniff.stderr).toBe('');
  });

  it('retains sniff warnings when skipped-header recovery is inapplicable', async () => {
    const explicitStdin = await runCommand(csvlook, ['--skip-lines', '1', '-'], {
      stdin: 'meta;data\nhead;er\nvalue\n',
    });
    expect(explicitStdin.stderr).not.toBe('');

    const directory = await mkdtemp(join(tmpdir(), 'csvlook-sniff-branches-'));
    directories.push(directory);
    const path = join(directory, 'single.csv');
    await writeFile(path, 'meta;data\nhead;er\nvalue\n');
    const withoutSkip = await runCommand(csvlook, [path], { cwd: directory });
    expect(withoutSkip.stderr).not.toBe('');
    const singleHeader = await runCommand(csvlook, ['--skip-lines', '1', path], {
      cwd: directory,
    });
    expect(singleHeader.stderr).not.toBe('');
  });
});
