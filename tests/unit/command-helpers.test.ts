import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { missingValueError } from '@cli/commands/argparse-errors';
import { argparseOptionInfo } from '@cli/commands/argparse-manifest';
import {
  argparseMessage,
  argparseValuesForOption,
  hasAtLeastOneArgparseValue,
  isMissingArgparseValue,
  negativeNumberLike,
  parseOptionToken,
} from '@cli/commands/argparse-values';
import {
  detectArgparseSpecialAction,
  formatNames,
  normalizeTypedHeaders,
  parseCommandArgs,
  type PositionalArgs,
  positionalFile,
  rowsWithLineNumbers,
  validateTypedRows,
} from '@cli/commands/helpers';
import { CliError } from '@cli/errors';

type ParsedArgs = PositionalArgs & {
  delimiter?: string;
  noDoublequote?: boolean;
  quotechar?: string;
  quoting?: number;
  skipLines?: number;
  snifflimit?: number;
  verbose?: boolean;
};

const parse = (argv: string[]): Promise<ParsedArgs> =>
  parseCommandArgs<ParsedArgs>('csvcut', argv, (parser) =>
    parser
      .option('delimiter', { alias: 'd', type: 'string' })
      .option('skip-lines', { alias: 'K', type: 'number' })
      .option('verbose', { alias: 'v', type: 'boolean' }),
  );

const expectCliError = async (promise: Promise<unknown>, message: string): Promise<void> => {
  try {
    await promise;
    throw new Error('Expected CLI parsing to fail');
  } catch (error) {
    expect(error).toBeInstanceOf(CliError);
    expect(error).toMatchObject({ exitCode: 2 });
    expect((error as CliError).message).toContain(message);
  }
};

describe('parseCommandArgs', () => {
  it('parses canonical long and useful short options', async () => {
    const parsed = await parse(['--delimiter=;', '-K', '1', '--verbose', 'input.csv']);

    expect(parsed.delimiter).toBe(';');
    expect(parsed.skipLines).toBe(1);
    expect(parsed.verbose).toBe(true);
    expect(parsed._).toEqual(['input.csv']);
  });

  it('supports unique abbreviations and value-bearing short clusters', async () => {
    const parsed = await parse(['--deli=;', '-vK1', '-bq', "'", 'input.csv']);
    expect(parsed).toMatchObject({
      delimiter: ';',
      verbose: true,
      skipLines: 1,
      noDoublequote: true,
      quotechar: "'",
    });
    expect(parsed._).toEqual(['input.csv']);
  });

  it('rejects unknown and ambiguous options', async () => {
    await expect(parse(['--does-not-exist'])).rejects.toMatchObject({ exitCode: 2 });
    await expectCliError(parse(['--del']), 'ambiguous option');
  });

  it('uses native parser diagnostics', async () => {
    await expect(
      parseCommandArgs<PositionalArgs>('custom', [], (parser) =>
        parser.check(() => 'Invalid custom option'),
      ),
    ).rejects.toMatchObject({
      exitCode: 2,
      message: 'Invalid custom option',
    });
  });

  it('preserves option-like positionals after the option boundary', async () => {
    const parsed = await parse(['--', '-v']);

    expect(parsed.verbose).toBeUndefined();
    expect(parsed._).toEqual(['-v']);
  });

  it('reports missing option values with command usage', async () => {
    await expectCliError(parse(['-d']), 'expected one argument');
  });

  it('reports invalid integers and choices', async () => {
    await expectCliError(parse(['-Kfoo']), "invalid int value: 'foo'");
    await expectCliError(
      parseCommandArgs<PositionalArgs>('csvformat', ['-U9'], (parser) => parser),
      'invalid choice',
    );
  });

  it('accepts supported integer spellings', async () => {
    expect(
      (await parseCommandArgs<ParsedArgs>('csvsort', ['-y', '١'], (parser) => parser)).snifflimit,
    ).toBe(1);
    expect(
      (await parseCommandArgs<ParsedArgs>('csvsort', ['-y', '1_0'], (parser) => parser)).snifflimit,
    ).toBe(10);
  });

  it('treats negative-number tokens as positionals', async () => {
    expect(
      (await parseCommandArgs<PositionalArgs>('csvsort', ['-1'], (parser) => parser))._,
    ).toEqual(['-1']);
    expect(
      (await parseCommandArgs<PositionalArgs>('csvsort', ['-.5'], (parser) => parser))._,
    ).toEqual(['-.5']);
  });

  it('rejects explicit boolean values', async () => {
    await expectCliError(parse(['--verbose=true']), 'ignored explicit argument');
  });

  it('rejects invalid short-cluster tails', async () => {
    await expectCliError(parse(['-vxZ']), 'unrecognized arguments: -Z');
  });

  it('rejects extra positional files', async () => {
    await expectCliError(parse(['one.csv', 'two.csv']), 'unrecognized arguments: two.csv');
  });

  it('accepts multiple values before the next option', async () => {
    const parsed = await parseCommandArgs<PositionalArgs & { nullValue?: string[] }>(
      'in2csv',
      ['--null-value', 'null', '-1', '--format', 'csv'],
      (parser) => parser,
    );
    expect(parsed.nullValue).toEqual(['null', '-1']);
  });

  it('accepts inline and lone-dash values', async () => {
    expect((await parse(['--delimiter', '-'])).delimiter).toBe('-');
    const parsed = await parseCommandArgs<PositionalArgs & { nullValue?: string[] }>(
      'in2csv',
      ['--null-value=null', '--format=csv'],
      (parser) => parser,
    );
    expect(parsed.nullValue).toEqual(['null']);
  });

  it.each(['dialect', 'quoting', 'out-quoting'])(
    'normalizes invalid %s choices',
    async (option) => {
      await expectCliError(
        parseCommandArgs<PositionalArgs>('csvcut', [], (parser) =>
          parser.check(
            () => `Invalid values:\n  Argument: ${option}, Given: "bogus", Choices: "csv", plain`,
          ),
        ),
        'invalid choice',
      );
    },
  );

  it('parses commands without a manifest entry and restores protected arrays', async () => {
    const custom = await parseCommandArgs<PositionalArgs & { values?: string[] }>(
      'custom-command',
      ['--values=a', '--', '-2'],
      (parser) => parser.option('values', { type: 'array', string: true }),
    );
    expect(custom.values).toEqual(['a']);
    expect(custom._).toEqual(['-2']);
  });

  it('normalizes inline and attached Unicode integer values', async () => {
    expect(
      (await parseCommandArgs<ParsedArgs>('csvsort', ['--snifflimit=١_٠'], (parser) => parser))
        .snifflimit,
    ).toBe(10);
    expect(
      (await parseCommandArgs<ParsedArgs>('csvsort', ['-y١٠'], (parser) => parser)).snifflimit,
    ).toBe(10);
  });
});

describe('detectArgparseSpecialAction', () => {
  it('recognizes exact help and version options', () => {
    expect(detectArgparseSpecialAction('csvcut', ['--help'])).toBe('help');
    expect(detectArgparseSpecialAction('csvcut', ['-h'])).toBe('help');
    expect(detectArgparseSpecialAction('csvcut', ['--version'])).toBe('version');
    expect(detectArgparseSpecialAction('csvcut', ['-V'])).toBe('version');
  });

  it('recognizes abbreviations and clusters', () => {
    expect(detectArgparseSpecialAction('csvcut', ['--he'])).toBe('help');
    expect(detectArgparseSpecialAction('csvcut', ['--vers'])).toBe('version');
    expect(detectArgparseSpecialAction('csvcut', ['-hv'])).toBe('help');
  });

  it('stops option parsing at the boundary', () => {
    expect(detectArgparseSpecialAction('csvcut', ['--', '--help'])).toBeUndefined();
    expect(detectArgparseSpecialAction('csvcut', ['--', '-V'])).toBeUndefined();
  });

  it('handles commands without manifests and value-bearing options', () => {
    expect(detectArgparseSpecialAction('custom', ['--help'])).toBe('help');
    expect(detectArgparseSpecialAction('custom', ['-V'])).toBe('version');
    expect(detectArgparseSpecialAction('custom', ['--', '--help'])).toBeUndefined();
    expect(detectArgparseSpecialAction('csvcut', ['-cname', '--help'])).toBe('help');
    expect(detectArgparseSpecialAction('csvcut', ['-c', '--help'])).toBeUndefined();
    expect(detectArgparseSpecialAction('in2csv', ['--null-value=a', '--help'])).toBe('help');
    expect(detectArgparseSpecialAction('in2csv', ['--null-value'])).toBeUndefined();
    expect(detectArgparseSpecialAction('in2csv', ['--null-value', 'a', 'b', '--help'])).toBe(
      'help',
    );
  });
});

describe('argparse token and message helpers', () => {
  const info = argparseOptionInfo('simple-csv-cut');
  if (!info) throw new Error('csvcut argparse manifest is missing');

  it('extracts fixed, plus, long-inline, and short-inline values', () => {
    const long = argparseValuesForOption(
      ['--delimiter=;', 'tail'],
      0,
      { option: '--delimiter', hasInlineValue: true },
      { kind: 'fixed', count: 1 },
    );
    expect([...long]).toEqual([';']);
    expect(long.consumed).toBe(0);

    const short = argparseValuesForOption(
      ['-d;', 'tail'],
      0,
      { option: '-d', hasInlineValue: true },
      { kind: 'fixed', count: 1 },
    );
    expect([...short]).toEqual([';']);

    const plus = argparseValuesForOption(
      ['--null-value', 'a', '-1', '--format', 'csv'],
      0,
      { option: '--null-value', hasInlineValue: false },
      { kind: 'plus' },
    );
    expect([...plus]).toEqual(['a', '-1']);
    expect(plus.consumed).toBe(2);
  });

  it('classifies boundaries, positionals, negatives, long options, and short values', () => {
    expect(parseOptionToken('--', info)).toEqual({ hasInlineValue: false, stopOptions: true });
    expect(parseOptionToken('file.csv', info)).toEqual({
      hasInlineValue: false,
      stopOptions: false,
    });
    expect(parseOptionToken('-', info)).toEqual({ hasInlineValue: false, stopOptions: false });
    expect(parseOptionToken('-1', info)).toEqual({ hasInlineValue: false, stopOptions: false });
    expect(parseOptionToken('--delimiter=;', info)).toMatchObject({
      option: '--delimiter',
      hasInlineValue: true,
    });
    expect(parseOptionToken('--help', info)).toMatchObject({
      option: '--help',
      hasInlineValue: false,
    });
    expect(parseOptionToken('-d;', info)).toMatchObject({ option: '-d', hasInlineValue: true });
    expect(parseOptionToken('-v', info)).toMatchObject({ option: '-v', hasInlineValue: false });
  });

  it('detects missing values and Unicode negative-number tokens', () => {
    const in2csvInfo = argparseOptionInfo('simple-csv-in2csv');
    if (!in2csvInfo) throw new Error('in2csv argparse manifest is missing');
    expect(hasAtLeastOneArgparseValue([], 0, true)).toBe(true);
    expect(hasAtLeastOneArgparseValue(['value'], 0, false)).toBe(true);
    expect(hasAtLeastOneArgparseValue(['--help'], 0, false)).toBe(false);
    expect([undefined, '--', '-', '-1', 'value', '--help'].map(isMissingArgparseValue)).toEqual([
      true,
      true,
      false,
      false,
      false,
      true,
    ]);
    expect(negativeNumberLike('-١')).toBe(true);
    expect(negativeNumberLike('-.٥')).toBe(true);
    expect(negativeNumberLike('--1')).toBe(false);
    expect(missingValueError(in2csvInfo, ['--null-value'])).toBe(
      'argument --null-value: expected at least one argument',
    );
  });

  it('normalizes unknown arguments and invalid choices', () => {
    expect(
      argparseMessage('csvcut', 'Unknown arguments: badOption, bad-option, x', [
        '--bad-option=value',
        '-x',
      ]),
    ).toContain('unrecognized arguments: --bad-option=value -x');
    expect(argparseMessage('csvcut', 'Unknown argument: q', [])).toContain(
      'unrecognized arguments: -q',
    );
    expect(argparseMessage('custom', 'Unknown argument: bad', ['--bad'])).toBe(
      'Unknown argument: bad',
    );
    expect(
      argparseMessage(
        'csvcut',
        'Invalid values:\n  Argument: quoting, Given: "9", Choices: "0", "1"',
        [],
      ),
    ).toContain("argument -u/--quoting: invalid choice: '9' (choose from '0', '1')");
    expect(
      argparseMessage(
        'csvcut',
        'Invalid values:\n  Argument: unknown, Given: x, Choices: a, b',
        [],
      ),
    ).toContain('Invalid values:');
    expect(argparseMessage('csvcut', 'plain error', [])).toBe('plain error');
  });
});

describe('command helper outputs', () => {
  it('extracts first positional file', () => {
    expect(positionalFile({ _: [] })).toBeUndefined();
    expect(positionalFile({ _: [42, 'later.csv'] })).toBe('42');
  });

  it('formats one-based, zero-based, BOM, and empty name lists', () => {
    expect(formatNames(['one', 'two'])).toBe('  1: one\n  2: two\n');
    expect(formatNames(['one'], true, true)).toBe('\uFEFF  0: one\n');
    expect(formatNames([])).toBe('');
  });

  it('adds configurable line-number columns', () => {
    expect(rowsWithLineNumbers(['name'], [['a'], ['b']], 10, 'row')).toEqual({
      headers: ['row', 'name'],
      rows: [
        ['10', 'a'],
        ['11', 'b'],
      ],
    });
  });

  it('normalizes blank and duplicate headers with stable warnings', () => {
    const result = normalizeTypedHeaders(['', 'named', '', 'named'], process.cwd());

    expect(result.headers).toEqual(['a', 'named', 'c', 'named_2']);
    expect(result.stderr).toContain('Column 0 has no name. Using "a".');
    expect(result.stderr).toContain('Column 2 has no name. Using "c".');
    expect(result.stderr).toContain('Column name "named" already exists');
    expect(result.stderr).toContain(
      fileURLToPath(new URL('../../src/cli/commands/helpers.ts', import.meta.url)),
    );
  });

  it('accepts narrow rows and rejects wider rows with their index', () => {
    expect(() => {
      validateTypedRows(['a', 'b'], [['1'], ['2', '3']]);
    }).not.toThrow();
    expect(() => {
      validateTypedRows(['a'], [['1'], ['2', '3']]);
    }).toThrow('ValueError: Row 1 has 2 values, but Table only has 1 columns.');
  });
});
