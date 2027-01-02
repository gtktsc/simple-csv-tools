import { readFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { execa } from 'execa';
import { describe, expect, it } from 'vitest';

import { VERSION } from '../../src/version.js';

const root = resolve(import.meta.dirname, '../..');
const hasBinRecord = (value: unknown): value is { bin: Record<string, string> } => {
  if (typeof value !== 'object' || value === null || !('bin' in value)) return false;
  const bin = value.bin;
  return (
    typeof bin === 'object' &&
    bin !== null &&
    Object.values(bin).every((path) => typeof path === 'string')
  );
};
const metadata: unknown = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
if (!hasBinRecord(metadata)) throw new Error('Package metadata must declare binaries');
const bins = Object.keys(metadata.bin).sort();
const expectedBins = [
  'simple-csv-clean',
  'simple-csv-cut',
  'simple-csv-dedupe',
  'simple-csv-diff',
  'simple-csv-format',
  'simple-csv-grep',
  'simple-csv-in2csv',
  'simple-csv-join',
  'simple-csv-js',
  'simple-csv-json',
  'simple-csv-look',
  'simple-csv-sort',
  'simple-csv-sql',
  'simple-csv-sql2csv',
  'simple-csv-stack',
  'simple-csv-stat',
];

describe('built command-line package', () => {
  it('exposes only namespaced executable names', () => {
    expect(bins).toEqual(expectedBins);
  });

  it('starts every executable shim', async () => {
    for (const bin of bins) {
      const result = await runBin(bin, ['--version']);
      expect(result.exitCode, `${bin}: ${result.stderr}`).toBe(0);
      expect(result.stdout).toBe(`${bin} ${VERSION}\n`);
    }
  });

  it('pipes output between built commands', async () => {
    const cut = await runBin('simple-csv-cut', ['-c', 'name'], 'name,value\na,1\nb,2\n');
    expect(cut.exitCode, cut.stderr).toBe(0);
    expect(cut.stdout).toBe('name\na\nb\n');

    const json = await runBin('simple-csv-json', [], cut.stdout);
    expect(json.exitCode, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual([{ name: 'a' }, { name: 'b' }]);
  });

  it('preserves parser exit codes and diagnostics', async () => {
    const result = await runBin('simple-csv-cut', ['--definitely-invalid']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      'simple-csv-cut: error: unrecognized arguments: --definitely-invalid',
    );
  });

  it.each(['-bv', '--verb'])('honors parsed verbose spelling %s', async (verbose) => {
    const result = await runBin('simple-csv-cut', [
      verbose,
      '-c',
      '1',
      'tests/fixtures/no_such.csv',
    ]);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/^FileNotFoundError: .+\n\s+at\s/m);
    expect(result.stderr).not.toContain('Traceback (most recent call last):');
  });

  it('does not parse a positional -v after the option boundary', async () => {
    const result = await runBin('simple-csv-cut', ['--', '-v']);

    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("No such file or directory: '-v'");
    expect(result.stderr).not.toMatch(/\n\s+at\s/);
  });

  it('keeps verbose parser failures concise', async () => {
    const result = await runBin('simple-csv-cut', ['-v', '--definitely-invalid']);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      'simple-csv-cut: error: unrecognized arguments: --definitely-invalid',
    );
    expect(result.stderr).not.toMatch(/\n\s+at\s/);
  });

  it.each(['--help', '--version'])(
    'treats positional %s after -- as a filename',
    async (filename) => {
      const result = await runBin('simple-csv-cut', ['--', filename]);

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(`No such file or directory: '${filename}'`);
    },
  );

  it.each(['--verb', '-dfoo'])(
    'does not normalize positional option-like filename %s',
    async (filename) => {
      const result = await runBin('simple-csv-cut', ['--', filename]);

      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`No such file or directory: '${filename}'`);
    },
  );

  it.each(['--vers', '-vV'])('supports argparse version spelling %s', async (versionArg) => {
    const result = await runBin('simple-csv-cut', [versionArg]);

    expect(result).toMatchObject({
      exitCode: 0,
      stdout: `simple-csv-cut ${VERSION}\n`,
      stderr: '',
    });
  });

  it.each(['--he', '-hv'])('uses canonical help for argparse spelling %s', async (helpArg) => {
    const [result, canonical] = await Promise.all([
      runBin('simple-csv-cut', [helpArg]),
      runBin('simple-csv-cut', ['--help']),
    ]);

    expect(result).toMatchObject({ exitCode: 0, stdout: canonical.stdout, stderr: '' });
  });

  it.each(['--help', '--version'])(
    'reports a missing option value before processing %s',
    async (specialAction) => {
      const result = await runBin('simple-csv-cut', ['-d', specialAction]);

      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain('argument -d/--delimiter: expected one argument');
    },
  );

  it.each([
    ['--no', '--no-doublequote, --no-header-row, --not-columns'],
    ['--ver', '--verbose, --version'],
  ])('reports ambiguous argparse abbreviation %s', async (argument, candidates) => {
    const result = await runBin('simple-csv-cut', [argument]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(`ambiguous option: ${argument} could match ${candidates}`);
  });

  it.each([
    [['-vK', '1', 'tests/fixtures/dummy.csv'], '1,2,3\n'],
    [['-bq', 'x', 'tests/fixtures/dummy.csv'], 'a,b,c\n1,2,3\n'],
  ] as const)('supports argparse short option clusters %#', async (args, stdout) => {
    const result = await runBin('simple-csv-cut', [...args]);

    expect(result).toMatchObject({ exitCode: 0, stdout, stderr: '' });
  });

  it('formats streaming verbose failures exactly once', async () => {
    const result = await runBin('simple-csv-cut', ['-v', '-z', '1', '-c', '1'], 'a,b\nxx,2\n');

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('a\n');
    expect(result.stderr.match(/\bfieldSizeLimitError \(/g)).toHaveLength(1);
    expect(result.stderr.match(/\bcsvcutStreamOutput \(/g)).toHaveLength(1);
  });

  it.each([
    {
      name: 'before quoted newline',
      args: ['-z', '1', '-c', '1'],
      input: '"a\nb",c\nx,y\n',
      stdout: '',
      limit: 1,
      line: 1,
    },
    {
      name: 'after quoted newline with partial output',
      args: ['-z', '2', '-c', '1'],
      input: 'h,k\n"a\nb",c\nx,y\n',
      stdout: 'h\n',
      limit: 2,
      line: 3,
    },
    {
      name: 'after a skipped physical line',
      args: ['-K', '1', '-z', '3', '-c', '1'],
      input: 'metadata\nh\nlong\n',
      stdout: 'h\n',
      limit: 3,
      line: 2,
    },
    {
      name: 'with CRLF inside a quoted field',
      args: ['-z', '2', '-c', '1'],
      input: 'h\r\n"a\r\nbc"\r\n',
      stdout: 'h\n',
      limit: 2,
      line: 2,
    },
    {
      name: 'before a later bare-CR error with an explicit escape',
      args: ['-p', '\\', '-z', '3', '-c', '1'],
      input: 'h\nlong,1\r3,4\n',
      stdout: 'h\n',
      limit: 3,
      line: 2,
    },
  ])('formats streaming field-size failure $name', async ({ args, input, stdout, limit, line }) => {
    const result = await runBin('simple-csv-cut', args, input);

    expect(result).toMatchObject({
      exitCode: 1,
      stdout,
      stderr: `FieldSizeLimitError: CSV contains a field longer than the maximum length of ${limit} characters on line ${line}. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.\n`,
    });
  });

  it('drops skipped physical lines before the streaming parser sees quotes', async () => {
    const result = await runBin('simple-csv-cut', ['-K', '1', '-c', '1'], '"metadata\na,b\n1,2\n');

    expect(result).toMatchObject({ exitCode: 0, stdout: 'a\n1\n', stderr: '' });
  });

  it('normalizes CRLF fields from files before streaming field-limit checks', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-field-limit-'));
    const path = join(directory, 'input.csv');
    await writeFile(path, 'h,k\r\n"a\r\nb",z\r\n');

    try {
      const failure = await runBin('simple-csv-cut', ['-z', '2', '-c', '1', path]);
      expect(failure).toMatchObject({
        exitCode: 1,
        stdout: 'h\n',
        stderr:
          'FieldSizeLimitError: CSV contains a field longer than the maximum length of 2 characters on line 3. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.\n',
      });

      const success = await runBin('simple-csv-cut', ['-z', '3', '-c', '1', path]);
      expect(success).toMatchObject({ exitCode: 0, stdout: 'h\n"a\nb"\n', stderr: '' });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('preserves stdin CRLF expansion in streaming field-limit checks and output', async () => {
    const input = 'h\r\n"a\r\nb"\r\n';
    const failure = await runBin('simple-csv-cut', ['-z', '3', '-c', '1'], input);
    expect(failure).toMatchObject({
      exitCode: 1,
      stdout: 'h\n',
      stderr:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 3 characters on line 3. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.\n',
    });

    const success = await runBin('simple-csv-cut', ['-z', '4', '-c', '1'], input);
    expect(success).toMatchObject({ exitCode: 0, stdout: 'h\n"a\n\nb"\n', stderr: '' });
  });
});

const runBin = (bin: string, args: string[], input?: string) => {
  const entryPoint = metadata.bin[bin];
  if (entryPoint === undefined) throw new Error(`Unknown package binary: ${bin}`);
  return execa(process.execPath, [resolve(root, entryPoint), ...args], {
    cwd: root,
    input,
    reject: false,
    stripFinalNewline: false,
  });
};
