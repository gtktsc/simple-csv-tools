import { describe, expect, it } from 'vitest';

import { parseStringSequence, readStringToken } from '@adapters/sql/option-strings';
import {
  parseLiteral,
  parseSqlOptionPairs,
  resolveEngineOptions,
  resolveExecutionOptions,
  validateEngineOptions,
  validateExecutionOptions,
} from '@adapters/sql/options';
import { csvsql } from '@cli/commands/csvsql';
import { sql2csv } from '@cli/commands/sql2csv';

import { runCommand } from '../helpers/run-command.js';

describe('SQL option compatibility', () => {
  it('parses literal option values', () => {
    expect(
      parseSqlOptionPairs([
        'enabled',
        'True',
        'missing',
        'None',
        'count',
        '12',
        'nested',
        "{'items': [1, 'x']}",
      ]),
    ).toEqual({
      enabled: true,
      missing: null,
      count: 12,
      nested: { items: [1, 'x'] },
    });
    expect(parseLiteral('plain')).toBe('plain');
  });

  it('rejects incomplete SQL option pairs before backend execution', () => {
    expect(parseSqlOptionPairs(undefined)).toEqual({});
    expect(parseSqlOptionPairs([])).toEqual({});
    expect(() => parseSqlOptionPairs(['echo'])).toThrow(
      'SQL options must be provided as key/value pairs.',
    );
  });

  it('parses numeric bases, escapes, and nested containers', () => {
    expect(parseLiteral('-0x10')).toBe(-16);
    expect(parseLiteral('0b1010')).toBe(10);
    expect(parseLiteral('0o10')).toBe(8);
    expect(parseLiteral('+1_000')).toBe(1000);
    expect(parseLiteral("'a\\n\\x42\\u0043'")).toBe('a\nBC');
    expect(parseLiteral('[]')).toEqual([]);
    expect(parseLiteral('()')).toEqual([]);
    expect(parseLiteral('{}')).toEqual({});
    expect(parseLiteral("['a,b', {'x:y': (1, 2)}, 'it\\'s']")).toEqual([
      'a,b',
      { 'x:y': [1, 2] },
      "it's",
    ]);
    expect(parseLiteral('[1,]')).toEqual([1]);
    expect(parseLiteral("{'items': [1, 2,]}")).toEqual({ items: [1, 2] });
  });

  it('preserves integers outside the safe Number range as bigint', () => {
    expect(parseLiteral('9007199254740991')).toBe(9007199254740991);
    expect(parseLiteral('9007199254740992')).toBe(9007199254740992n);
    expect(parseLiteral('9007199254740993')).toBe(9007199254740993n);
    expect(parseLiteral('-9007199254740993')).toBe(-9007199254740993n);
    expect(parseLiteral('0x20000000000001')).toBe(9007199254740993n);
  });

  it('distinguishes parenthesized values from tuple literals', () => {
    expect(parseLiteral('(1)')).toBe(1);
    expect(parseLiteral("('value')")).toBe('value');
    expect(parseLiteral('((1))')).toBe(1);
    expect(parseLiteral('(1,)')).toEqual([1]);
    expect(parseLiteral('(1, 2)')).toEqual([1, 2]);
  });

  it('parses unparenthesized tuple literals', () => {
    expect(parseLiteral('1, 2')).toEqual([1, 2]);
    expect(parseLiteral('1,')).toEqual([1]);
    expect(parseLiteral('9007199254740993,')).toEqual([9007199254740993n]);
    expect(parseLiteral('unknown,')).toBe('unknown,');
    expect(() => parseLiteral('1,,2')).toThrow(SyntaxError);
  });

  it('applies one unary sign around a grouped numeric literal', () => {
    expect(parseLiteral('-(1)')).toBe(-1);
    expect(parseLiteral('- (1)')).toBe(-1);
    expect(parseLiteral('+(0x10)')).toBe(16);
    expect(parseLiteral('- ( 0x10 )')).toBe(-16);
    expect(parseLiteral('-(1.5)')).toBe(-1.5);
    expect(parseLiteral('-(9007199254740993)')).toBe(-9007199254740993n);
    expect(parseLiteral('+((1))')).toBe(1);
    expect(parseLiteral('-(-1)')).toBe('-(-1)');
    expect(parseLiteral('+(True)')).toBe('+(True)');
  });

  it('parses ordinary string literal forms', () => {
    expect(parseStringSequence('')).toBeUndefined();
    expect(parseStringSequence("'a'\\\r\n'b'")).toEqual({ supported: true, value: 'ab' });
    expect(parseLiteral("'a' 'b'")).toBe('ab');
    expect(parseLiteral("u'hello'")).toBe('hello');
    expect(parseLiteral("U'hello'")).toBe('hello');
    expect(parseLiteral("r'\\n'")).toBe('\\n');
    expect(parseLiteral("u'a' r'b\\n'")).toBe('ab\\n');
    expect(parseLiteral("'\\141\\142\\143'")).toBe('abc');
    expect(parseLiteral("'\\0\\07\\101'")).toBe('\0\u0007A');
    expect(parseLiteral("'''hello\nworld'''")).toBe('hello\nworld');
    expect(parseLiteral('"""hello\nworld"""')).toBe('hello\nworld');
    expect(parseLiteral("'\\x41\\u0042\\U0001F600'")).toBe('AB😀');
    expect(parseLiteral("'a\\\nb'")).toBe('ab');
    expect(parseLiteral("'a\\\r\nb'")).toBe('ab');
    expect(parseLiteral("'a'\\\n'b'")).toBe('ab');
    expect(parseLiteral("'a' \\\n 'b'")).toBe('ab');
    expect(parseLiteral("'x' # comment")).toBe('x');
    expect(parseLiteral("'\\q'")).toBe('\\q');
    expect(parseLiteral("{u'key': '''a,b:c'''}")).toEqual({ key: 'a,b:c' });
    expect(parseLiteral("('a'\n'b')")).toBe('ab');
    expect(parseLiteral("b'x'")).toBe("b'x'");
    expect(parseLiteral("f'x'")).toBe("f'x'");
    expect(readStringToken("xr'value'", 1)).toBeUndefined();
  });

  it('rejects line-separated top-level strings and incompatible legacy prefixes', () => {
    expect(() => parseLiteral("'a'\n'b'")).toThrow(SyntaxError);
    expect(() => parseLiteral("ur'x'")).toThrow("'u' and 'r' prefixes are incompatible");
    expect(() => parseLiteral("ru'x'")).toThrow("'u' and 'r' prefixes are incompatible");
    expect(() => parseLiteral("'''unterminated")).toThrow(SyntaxError);
    expect(() => parseLiteral("'\\x1'")).toThrow(SyntaxError);
    expect(() => parseLiteral("'\\u123'")).toThrow(SyntaxError);
    expect(() => parseLiteral("'\\U00110000'")).toThrow(SyntaxError);
    expect(() => parseLiteral("f'{1+}'")).toThrow(
      "f-string: expecting '=', or '!', or ':', or '}'",
    );
    expect(() => parseLiteral("'first\nsecond'")).toThrow(
      'unterminated string literal (detected at line 1)',
    );
  });

  it('propagates SyntaxError for malformed tokens and expressions', () => {
    for (const literal of [
      '01',
      '0_1',
      '0x',
      '0x1_',
      '1_',
      '1__0',
      '1e',
      '[1 if 2]',
      '{1::2}',
      'pass',
      'assert',
      'assert True',
      '1 + * 2',
      '1+*2',
      '1*/2',
      '1.bit_length()',
      "uu'x'",
      "rr'x'",
      'x=1',
      '1%%2',
      'elif x: pass',
      "bf'x'",
      "f'{1+}'",
      '1 for x in y',
      '- \n1',
    ]) {
      expect(() => parseLiteral(literal), literal).toThrow(SyntaxError);
    }
  });

  it('accepts valid zero and base-prefix underscore forms', () => {
    expect(parseLiteral('00')).toBe(0);
    expect(parseLiteral('0_0')).toBe(0);
    expect(parseLiteral('0x_10')).toBe(16);
  });

  it('accepts whitespace between a unary sign and a number', () => {
    expect(parseLiteral('+ 1')).toBe(1);
    expect(parseLiteral('- 1')).toBe(-1);
    expect(parseLiteral('- 9007199254740993')).toBe(-9007199254740993n);
    expect(parseLiteral('+ unknown')).toBe('+ unknown');
  });

  it('reports the malformed prefixed integer kind', () => {
    expect(() => parseLiteral('0x')).toThrow('invalid hexadecimal literal');
    expect(() => parseLiteral('0b')).toThrow('invalid binary literal');
    expect(() => parseLiteral('0o')).toThrow('invalid octal literal');
  });

  it('rejects malformed container syntax', () => {
    for (const literal of [
      '[1,,2]',
      '[,1]',
      '(1,,2)',
      "{'items': [1,,2]}",
      '[1 2]',
      '[True False]',
      '[unknown value]',
      "['text' 1]",
      '[1, (2]',
      '[1',
      ']',
      '{: 1}',
      "{'a':}",
      "['unterminated]",
      '(1)(2)',
    ]) {
      expect(() => parseLiteral(literal), literal).toThrow(SyntaxError);
    }
    expect(() => parseLiteral('[1,,2]')).toThrow('SyntaxError: invalid syntax (<unknown>, line 1)');
  });

  it('preserves syntactically valid unsupported expressions', () => {
    for (const literal of [
      'unknown',
      'foo(1)',
      '[unknown]',
      "{unknown: 'value'}",
      "{'value': unknown}",
      '[1 + 2]',
      '[foo (1)]',
      '[not True]',
      '[not  True]',
      '(unknown)',
      '1 if condition else 2',
      '[1 for item in values]',
      '[item for item in values if item]',
      '1j',
      '0x1.bit_length()',
      '0x1 + 2',
      '0x1.foo',
      '1 + -2',
      '1 ** 2',
      '1 .bit_length()',
      '1+-2',
      '1*-2',
      '1**2',
      '1//2',
      '1.0.real',
      '1.e2.real',
      '1e2.real',
      '1.0.foo()',
      "f'{1+2}'",
      '+(1)(2)',
    ]) {
      expect(parseLiteral(literal), literal).toBe(literal);
    }
  });

  it('preserves unsupported set literals and stringifies typed dictionary keys', () => {
    expect(parseLiteral("['a' 'b']")).toEqual(['ab']);
    expect(parseLiteral("{'missing colon'}")).toBe("{'missing colon'}");
    expect(parseLiteral("{(1, 2): 'pair', None: 'nil', True: 'yes'}")).toEqual({
      '[1,2]': 'pair',
      null: 'nil',
      true: 'yes',
    });
    expect(parseLiteral("{9007199254740993: 'integer'}")).toEqual({
      '9007199254740993': 'integer',
    });
    expect(parseLiteral("{(9007199254740993,): 'tuple'}")).toEqual({
      '["9007199254740993n"]': 'tuple',
    });
  });

  it('rejects unsupported dialects', async () => {
    const result = await runCommand(csvsql, ['--dialect', 'unknown'], { stdin: 'a\n1\n' });
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("invalid choice: 'unknown'");
  });

  it('rejects engine options instead of silently ignoring them', async () => {
    const result = await runCommand(sql2csv, [
      '--engine-option',
      'future_option',
      'True',
      '--query',
      'select 1',
    ]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unsupported engine option 'future_option'");
  });

  it('rejects malformed literal syntax before executing a CLI query', async () => {
    const result = await runCommand(sql2csv, [
      '--engine-option',
      'echo',
      '[1,,2]',
      '--query',
      'select 1',
    ]);

    expect(result).toEqual({
      exitCode: 1,
      stdout: '',
      stderr: 'SyntaxError: invalid syntax (<unknown>, line 1)\n',
    });

    for (const literal of ['[1 2]', '[1, (2]', '[1', "{'a':}", "['unterminated]"]) {
      const malformed = await runCommand(sql2csv, [
        '--engine-option',
        'echo',
        literal,
        '--query',
        'select 1',
      ]);
      expect(malformed.exitCode, literal).toBe(1);
      expect(malformed.stdout, literal).toBe('');
      expect(malformed.stderr, literal).toMatch(/^SyntaxError:/);
    }
  });

  it('accepts no-op false options already matching native defaults', async () => {
    const result = await runCommand(sql2csv, [
      '--engine-option',
      'echo',
      'False',
      '--execution-option',
      'stream_results',
      'False',
      '--query',
      'select 1 as value',
    ]);
    expect(result).toMatchObject({ exitCode: 0, stdout: 'value\n1\n', stderr: '' });
  });

  it('uses upstream sql2csv execution defaults and accepts streaming controls', () => {
    expect(resolveExecutionOptions({})).toEqual({
      batchSize: 100,
      noParameters: true,
      streamResults: true,
    });
    expect(
      resolveExecutionOptions({
        no_parameters: false,
        stream_results: true,
        max_row_buffer: 23,
        yield_per: 7,
      }),
    ).toEqual({
      batchSize: 7,
      noParameters: false,
      streamResults: true,
    });
    expect(resolveExecutionOptions({ yield_per: 7, max_row_buffer: 23 }).batchSize).toBe(7);
    expect(() => resolveExecutionOptions({ yield_per: 0 })).toThrow('positive integer');
  });

  it('maps the documented Oracle thick_mode engine option', () => {
    expect(resolveEngineOptions({ thick_mode: true }, 'oracle')).toEqual({ thickMode: true });
    expect(
      resolveEngineOptions(
        {
          thick_mode: { lib_dir: '/opt/oracle', driver_name: 'simple-csv-tools' },
        },
        'oracle',
      ),
    ).toEqual({
      thickMode: { driver_name: 'simple-csv-tools', lib_dir: '/opt/oracle' },
    });
    expect(() => resolveEngineOptions({ thick_mode: true }, 'postgresql')).toThrow(
      'only supported for Oracle',
    );
    expect(resolveEngineOptions({ thick_mode: false }, 'oracle')).toEqual({});
    expect(() => resolveEngineOptions({ echo: 'debug' })).toThrow("KeyError: 'debug'");
  });

  it('validates engine and execution options through the public guards', () => {
    expect(() => {
      validateEngineOptions({ echo: false });
    }).not.toThrow();
    expect(() => {
      validateEngineOptions({ echo: true });
    }).toThrow("Unsupported engine option 'echo'");
    expect(() => {
      validateExecutionOptions({ max_row_buffer: 4 });
    }).not.toThrow();
    expect(resolveExecutionOptions({ max_row_buffer: 4 })).toEqual({
      batchSize: 4,
      noParameters: true,
      streamResults: true,
    });
    expect(() => {
      validateExecutionOptions({ max_row_buffer: 1.5 });
    }).toThrow("Execution option 'max_row_buffer' must be a positive integer.");
    expect(() => {
      validateExecutionOptions({ future_option: true });
    }).toThrow("Unsupported execution option 'future_option'");
  });
});
