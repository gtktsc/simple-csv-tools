import { describe, expect, it } from 'vitest';

import { csvformat, csvformatStream } from '@cli/commands/csvformat';
import { collectCliStreamResult } from '@cli/run';

const cwd = process.cwd();

const expectStreamMatchesBuffered = async (args: string[], stdin: string): Promise<void> => {
  const context = { cwd, env: {}, stdin };
  const [buffered, streamed] = await Promise.all([
    csvformat(args, context),
    collectCliStreamResult(csvformatStream(args, context)),
  ]);
  expect(streamed).toEqual(buffered);
};

describe('csvformat conditional streaming', () => {
  it.each([
    { name: 'empty input', args: [], stdin: '' },
    { name: 'BOM and line numbers', args: ['--add-bom', '-l'], stdin: 'a,b\n1,2\n' },
    { name: 'headerless skipped header', args: ['-H', '-E', '-l'], stdin: '1,2\n3,4\n' },
    { name: 'ASCII separators', args: ['-A'], stdin: 'a,b\n1,2\n' },
    { name: 'tab separators', args: ['-T'], stdin: 'a,b\n1,2\n' },
    {
      name: 'custom writer dialect',
      args: ['-D', '|', '-Q', "'", '-P', '\\', '-M', 'END'],
      stdin: 'a,b\n1,2\n',
    },
  ])('matches buffered output for $name', async ({ args, stdin }) => {
    await expectStreamMatchesBuffered(args, stdin);
  });

  it.each([
    {
      name: 'quotes every custom lineterminator character',
      args: ['-M', 'XY'],
      stdin: 'value\naXb\n',
      stdout: 'valueXY"aXb"XY',
    },
    {
      name: 'escapes multiline data in quote-none mode',
      args: ['-U', '3', '-P', '\\', '-M', 'X'],
      stdin: 'value\n"a\nb"\n',
      stdout: 'valueXa\\\nbX',
    },
  ])('matches runtime writer semantics when it $name', async ({ args, stdin, stdout }) => {
    const context = { cwd, env: {}, stdin };
    const [buffered, streamed] = await Promise.all([
      csvformat(args, context),
      collectCliStreamResult(csvformatStream(args, context)),
    ]);

    expect(buffered).toEqual({ exitCode: 0, stdout, stderr: '' });
    expect(streamed).toEqual(buffered);
  });

  it.each([
    { name: 'output quote-nonnumeric', args: ['-U', '2'], stdin: 'a,b\n1,2\n' },
    { name: 'input quote-nonnumeric', args: ['-u', '2'], stdin: '"a","b"\n1,2\n' },
    { name: 'input quote-strings', args: ['-u', '4'], stdin: '"a","b"\n1,2\n' },
    { name: 'input quote-not-null', args: ['-u', '5'], stdin: 'a,b\n1,2\n' },
    { name: 'skip initial space', args: ['-S'], stdin: 'a,b\n1, 2\n' },
    { name: 'output no-doublequote', args: ['-B', '-P', '\\'], stdin: 'a,b\n1,2\n' },
    { name: 'legacy encoding', args: ['-e', 'windows-1252'], stdin: 'a,b\n1,2\n' },
  ])('falls back to buffered behavior for $name', async ({ args, stdin }) => {
    await expectStreamMatchesBuffered(args, stdin);
  });

  it('preserves buffered partial output and diagnostics', async () => {
    await expectStreamMatchesBuffered(['-U', '3'], 'a,b\n1,"x,y"\n2,z\n');
    await expectStreamMatchesBuffered(['-U', '2'], '');
  });

  it('preserves empty partial output for first-record read-limit failures', async () => {
    await expect(
      csvformat(['-z', '1'], {
        cwd,
        env: {},
        stdin: 'wide\nvalue\n',
      }),
    ).resolves.toEqual({
      exitCode: 1,
      stdout: '',
      stderr:
        'FieldSizeLimitError: CSV contains a field longer than the maximum length of 1 characters on line 1. Try raising the maximum with the field_size_limit parameter, or try setting quoting=csv.QUOTE_NONE.\n',
    });
  });

  it('returns completed records before a later parser failure', async () => {
    const result = await csvformat(['-z', '2'], {
      cwd,
      env: {},
      stdin: 'a\n1\nwide\n',
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('a\n1\n');
    expect(result.stderr).toContain('FieldSizeLimitError');
  });

  it('preserves a BOM for empty parser and writer failures', async () => {
    const parseFailure = await csvformat(['-z', '1', '--add-bom'], {
      cwd,
      env: {},
      stdin: 'wide\n',
    });
    expect(parseFailure).toMatchObject({ exitCode: 1, stdout: '\uFEFF' });

    const writeFailure = await csvformat(['-U', '3', '--add-bom'], {
      cwd,
      env: {},
      stdin: 'a,b\n1,"x,y"\n',
    });
    expect(writeFailure.exitCode).toBe(1);
    expect(writeFailure.stdout.startsWith('\uFEFF')).toBe(true);
    expect(writeFailure.stderr).toContain('need to escape, but no escapechar set');
  });

  it('validates writer options before reading input', async () => {
    const delimiter = await csvformat(['-D', '||', '--add-bom'], {
      cwd,
      env: {},
      readStdin: () => {
        throw new Error('stdin must not be read');
      },
    });
    expect(delimiter.exitCode).toBe(1);
    expect(delimiter.stdout).toBe('\uFEFF');
    expect(delimiter.stderr).toContain('delimiter');
  });

  it('normalizes empty and repeated writer options', async () => {
    const result = await csvformat(
      ['-D', '|', '-D', '', '-M', 'END', '-M', '', '-E', '--skip-header'],
      { cwd, env: {}, stdin: 'a,b\n1,2\n' },
    );
    expect(result.stdout).toBe('1,2\n');
  });

  it('formats quote-nonnumeric exact decimals and ragged rows', async () => {
    const result = await csvformat(['-U', '2', '-l'], {
      cwd,
      env: {},
      stdin: 'positive,tiny,decimal,text,missing\n1e2,1e-7,.001,hello,\n-2e3,-1e-8,1.20,world\n',
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('1E+2,1E-7,0.001,"hello",""');
    expect(result.stdout).toContain('-2E+3,-1E-8,1.20,"world",""');
    expect(result.stdout).toContain('line_number');
  });

  it('rejects quote-nonnumeric rows wider than the header', async () => {
    const result = await csvformat(['-U', '2', '--add-bom'], {
      cwd,
      env: {},
      stdin: 'a\n1,2\n',
    });
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('\uFEFF');
    expect(result.stderr).toContain('Row 0 has 2 values, but Table only has 1 columns');
  });

  it('streams skip-header and headerless rows without line numbers', async () => {
    await expectStreamMatchesBuffered(['-E'], 'a,b\n1,2\n');
    await expectStreamMatchesBuffered(['-H'], '1,2\n3,4\n');
  });

  it('combines quote-nonnumeric with skipped headers and special Decimal forms', async () => {
    const result = await csvformat(['-U', '2', '-E'], {
      cwd,
      env: {},
      stdin: 'value\nNaN\n0.0\n12e2\n',
    });
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('NaN\n0.0\n1.2E+3\n');
  });

  it('streams quote-none output with its disabled quote marker', async () => {
    await expectStreamMatchesBuffered(['-U', '3', '-P', '\\'], 'value\nplain\n');
  });

  it('streams explicit stdin and standard output delimiter modes', async () => {
    await expectStreamMatchesBuffered(['-'], 'a,b\n1,2\n');
    await expectStreamMatchesBuffered(['-T'], 'a,b\n1,2\n');
    await expectStreamMatchesBuffered(['-A'], 'a,b\n1,2\n');
  });
});
