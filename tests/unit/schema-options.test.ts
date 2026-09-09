import { describe, expect, it } from 'vitest';

import { parseSchemaCommandOptions } from '@cli/schema-options';

describe('schema command options', () => {
  it('parses exact inline and boolean options while preserving values after --', () => {
    expect(
      parseSchemaCommandOptions([
        '--schema=lines.json',
        '--infer-schema',
        '--on-invalid=collect',
        '--rejects=bad.jsonl',
        '--allow-invalid',
        '--',
        '--schema',
      ]),
    ).toEqual({
      argv: ['--', '--schema'],
      active: true,
      schema: 'lines.json',
      strictSchema: false,
      inferSchema: true,
      onInvalid: 'collect',
      allowInvalid: true,
      rejects: 'bad.jsonl',
    });
  });

  it.each([
    [['--strict-schema'], '--strict-schema requires --schema'],
    [['--schema', 'x.json', '--strict-schema', '--infer-schema'], 'mutually exclusive'],
    [['--on-invalid', 'unknown'], 'invalid choice'],
    [['--on-invalid', 'collect'], 'requires --rejects'],
    [['--rejects', 'bad.jsonl'], 'only valid'],
    [['--on-invalid', 'collect', '--rejects', '-'], 'file path'],
    [['--schema', 'a.json', '--schema=b.json'], 'specified once'],
    [['--on-invalid', 'collect', '--rejects', 'a.jsonl', '--rejects=b.jsonl'], 'specified once'],
    [['--schema'], 'expected one argument'],
    [['--schema='], 'expected one argument'],
  ] as const)('rejects invalid schema argv %#', (argv, message) => {
    expect(() => parseSchemaCommandOptions(argv)).toThrow(message);
  });
});
