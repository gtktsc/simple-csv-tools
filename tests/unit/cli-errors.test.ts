import { describe, expect, it } from 'vitest';

import { CliError, formatCliError, recordCliVerbose, RequiredHeaderError } from '@cli/errors';

const context = { command: 'csvclean', cwd: '/tmp/simple-csv-tools' };

describe('CLI error formatting', () => {
  it('keeps non-verbose runtime errors concise', () => {
    const output = formatCliError(new Error('FileNotFoundError: missing.csv'), {
      ...context,
      argv: [],
    });

    expect(output).toBe('FileNotFoundError: missing.csv\n');
  });

  it('renders native frames for verbose runtime errors without synthetic paths', () => {
    const output = formatCliError(runtimeError(), {
      ...context,
      argv: ['--verbose'],
    });

    expect(output).toMatch(/^FileNotFoundError: missing\.csv\n\s+at\s/);
    expect(output).not.toContain('Error: FileNotFoundError');
    expect(output).not.toContain('.cache/simple-csv-tools');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('keeps argparse errors concise even when verbose was requested', () => {
    const output = formatCliError(new CliError('csvcut: error: bad option', 2), {
      ...context,
      argv: ['--verbose'],
    });

    expect(output).toBe('csvcut: error: bad option\n');
  });

  it('preserves domain error names in concise and verbose diagnostics', () => {
    const error = new RequiredHeaderError('A header is required.');

    expect(formatCliError(error, { ...context, argv: [] })).toBe(
      'RequiredHeaderError: A header is required.\n',
    );
    expect(formatCliError(error, { ...context, argv: ['--verbose'] })).toMatch(
      /^RequiredHeaderError: A header is required\.\n\s+at\s/,
    );
  });

  it('uses parsed verbosity for short clusters and long abbreviations', () => {
    for (const argv of [['-bv'], ['--verb']]) {
      recordCliVerbose(argv, true);
      expect(formatCliError(runtimeError(), { ...context, argv })).toMatch(/\n\s+at\s/);
    }
  });

  it('does not treat a positional -v after -- as verbose', () => {
    const argv = ['--', '-v'];
    recordCliVerbose(argv, false);

    expect(formatCliError(runtimeError(), { ...context, argv })).toBe(
      'FileNotFoundError: missing.csv\n',
    );
  });

  it('stops raw verbose scanning at the option boundary', () => {
    expect(
      formatCliError(runtimeError(), {
        ...context,
        argv: ['input.csv', '--', '-v'],
      }),
    ).toBe('FileNotFoundError: missing.csv\n');
    expect(
      formatCliError(runtimeError(), {
        ...context,
        argv: ['input.csv'],
      }),
    ).toBe('FileNotFoundError: missing.csv\n');
  });

  it('does not duplicate multiline error messages', () => {
    const error = new Error('OperationalError: first line\nsecond line');
    const output = formatCliError(error, { ...context, argv: ['-v'] });

    expect(output.match(/second line/g)).toHaveLength(1);
    expect(output).not.toContain('Error: OperationalError');
  });

  it('falls back to concise messages when no stack exists', () => {
    const error = new Error('ValueError: broken');
    error.stack = undefined;

    expect(formatCliError(error, { ...context, argv: ['-v'] })).toBe('ValueError: broken\n');
    expect(formatCliError('plain failure', { ...context, argv: ['-v'] })).toBe('plain failure\n');
  });

  it('includes causal messages and native frames in verbose diagnostics', () => {
    const cause = new Error('DatabaseError: connection failed');
    const error = new Error('OperationalError: query failed', { cause });
    const output = formatCliError(error, { ...context, argv: ['-v'] });

    expect(output).toMatch(/^OperationalError: query failed\n\s+at\s/m);
    expect(output).toMatch(/\nCaused by: DatabaseError: connection failed\n\s+at\s/m);
    expect(output.match(/connection failed/g)).toHaveLength(1);
  });

  it('renders overlapping causal stack frames once', () => {
    const cause = new Error('FieldSizeLimitError: oversized');
    cause.stack = [
      cause.toString(),
      '    at fieldSizeLimitError (csv-field-size.ts:1:1)',
      '    at sharedCaller (csv-stream.ts:1:1)',
      '    at commandOutput (csvcut.ts:1:1)',
    ].join('\n');
    const error = new Error('FieldSizeLimitError: oversized', { cause });
    error.stack = [
      error.toString(),
      '    at parseCsvRecords (csv.ts:1:1)',
      '    at sharedCaller (csv-stream.ts:1:1)',
      '    at commandOutput (csvcut.ts:1:1)',
      '    at runCli (run.ts:1:1)',
    ].join('\n');

    const output = formatCliError(error, { ...context, argv: ['-v'] });

    expect(output.match(/sharedCaller/g)).toHaveLength(1);
    expect(output.match(/commandOutput/g)).toHaveLength(1);
    expect(output).toContain(
      'Caused by: FieldSizeLimitError: oversized\n    at fieldSizeLimitError',
    );
  });

  it('preserves cause frames after a non-contiguous shared frame', () => {
    const cause = new Error('DatabaseError: failed');
    cause.stack = [
      cause.toString(),
      '    at causeOrigin (database.ts:1:1)',
      '    at sharedCaller (shared.ts:1:1)',
      '    at causeOnly (database.ts:2:1)',
    ].join('\n');
    const error = new Error('OperationalError: failed', { cause });
    error.stack = [
      error.toString(),
      '    at wrapper (query.ts:1:1)',
      '    at sharedCaller (shared.ts:1:1)',
      '    at outerOnly (query.ts:2:1)',
    ].join('\n');

    const output = formatCliError(error, { ...context, argv: ['-v'] });

    expect(output).toContain('    at causeOnly (database.ts:2:1)');
  });

  it('includes non-Error causes without inventing stack frames', () => {
    const error = new Error('OperationalError: query failed', { cause: 'socket closed' });

    expect(formatCliError(error, { ...context, argv: ['-v'] })).toContain(
      'Caused by: socket closed\n',
    );
  });

  it('falls back safely for absent and nonstandard nested stacks', () => {
    const missingStackCause = new Error('DatabaseError: no stack');
    missingStackCause.stack = undefined;
    expect(
      formatCliError(new Error('OperationalError: query failed', { cause: missingStackCause }), {
        ...context,
        argv: ['-v'],
      }),
    ).toContain('Caused by: DatabaseError: no stack\n');

    const multiline = new Error('ValueError: malformed');
    multiline.stack = 'custom stack header\n    at custom.ts:1:1';
    expect(formatCliError(multiline, { ...context, argv: ['-v'] })).toBe(
      'ValueError: malformed\n    at custom.ts:1:1\n',
    );

    const oneLine = new Error('ValueError: malformed');
    oneLine.stack = 'custom stack header';
    expect(formatCliError(oneLine, { ...context, argv: ['-v'] })).toBe('ValueError: malformed\n');
  });

  it('does not recurse forever through circular causes', () => {
    const error = new Error('CircularError: outer');
    error.cause = error;

    expect(formatCliError(error, { ...context, argv: ['-v'] })).toContain(
      'Caused by: CircularError: outer [circular]',
    );
  });
});

const runtimeError = (): Error => {
  return new Error('FileNotFoundError: missing.csv');
};
