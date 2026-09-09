import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  loadInputSchema,
  parseInputSchema,
  resolveInputSchema,
  validateSchemaRecord,
} from '@services/schema/input-schema';

describe('input schema', () => {
  const schema = parseInputSchema({
    IDENTFAK: { type: 'text', required: true },
    MONTH: { type: 'integer' },
    ACTIVE: { type: 'boolean' },
    DATA_WYST: { type: 'date', format: 'yyyyMMdd' },
    CREATED: { type: 'datetime', format: 'yyyy-MM-dd HH:mm:ss' },
    ZAPLATAB: { type: 'decimal', scale: 2 },
    RATIO: { type: 'number' },
    OPTIONAL: { type: 'text' },
  });

  it('resolves metadata first, source union second, and schema-only columns last', () => {
    const resolved = resolveInputSchema({
      schema,
      metadataHeaders: ['MONTH'],
      sourceHeaders: ['IDENTFAK', 'ACTIVE', 'DATA_WYST', 'CREATED', 'ZAPLATAB', 'RATIO'],
    });
    expect(resolved.headers).toEqual([
      'MONTH',
      'IDENTFAK',
      'ACTIVE',
      'DATA_WYST',
      'CREATED',
      'ZAPLATAB',
      'RATIO',
      'OPTIONAL',
    ]);
  });

  it('normalizes all seven types and preserves leading zero text', () => {
    const resolved = resolveInputSchema({
      schema,
      metadataHeaders: ['MONTH'],
      sourceHeaders: ['IDENTFAK', 'ACTIVE', 'DATA_WYST', 'CREATED', 'ZAPLATAB', 'RATIO'],
    });
    const result = validateSchemaRecord(
      {
        MONTH: '0007',
        IDENTFAK: '01',
        ACTIVE: 'yes',
        DATA_WYST: '20240229',
        CREATED: '2024-02-29 23:05:06',
        ZAPLATAB: '16253093.77',
        RATIO: '1.5',
      },
      resolved,
    );

    expect(result.issues).toEqual([]);
    expect(result.values).toEqual([
      '7',
      '01',
      'True',
      '2024-02-29',
      '2024-02-29 23:05:06',
      '16253093.77',
      '1.5',
      '',
    ]);
  });

  it('reports every issue in one record', () => {
    const resolved = resolveInputSchema({
      schema,
      metadataHeaders: ['MONTH'],
      sourceHeaders: ['IDENTFAK', 'ACTIVE', 'DATA_WYST', 'CREATED', 'ZAPLATAB', 'RATIO'],
    });
    const result = validateSchemaRecord(
      {
        MONTH: '9223372036854775808',
        IDENTFAK: '01',
        ACTIVE: 'maybe',
        DATA_WYST: '20230229',
        CREATED: '2024-02-29 25:05:06',
        ZAPLATAB: '1.234',
        RATIO: 'money',
      },
      resolved,
    );

    expect(result.issues.map(({ column }) => column)).toEqual([
      'MONTH',
      'ACTIVE',
      'DATA_WYST',
      'CREATED',
      'ZAPLATAB',
      'RATIO',
    ]);
  });

  it('rejects metadata collisions, missing required columns, and strict unknown columns', () => {
    expect(() =>
      resolveInputSchema({ schema, metadataHeaders: ['IDENTFAK'], sourceHeaders: ['IDENTFAK'] }),
    ).toThrow('metadata column collides');
    expect(() =>
      resolveInputSchema({ schema, metadataHeaders: ['MONTH'], sourceHeaders: ['ACTIVE'] }),
    ).toThrow('required column');
    expect(() =>
      resolveInputSchema({
        schema,
        metadataHeaders: ['MONTH'],
        sourceHeaders: ['IDENTFAK', 'EXTRA'],
        strict: true,
      }),
    ).toThrow('not described by schema');
  });

  it('validates schema structure and type-specific properties', () => {
    expect(() => parseInputSchema([])).toThrow('JSON object');
    expect(() => parseInputSchema({ value: { type: 'money' } })).toThrow('unsupported type');
    expect(() => parseInputSchema({ value: { type: 'date' } })).toThrow('requires format');
    expect(() => parseInputSchema({ value: { type: 'decimal', scale: 2.5 } })).toThrow('scale');
    expect(() => parseInputSchema({ value: { type: 'text', format: 'x' } })).toThrow('format');
  });

  it('honors null-value before decimal parsing and blanks semantics', () => {
    const decimalSchema = resolveInputSchema({
      schema: parseInputSchema({ amount: { type: 'decimal', scale: 2 } }),
      metadataHeaders: [],
      sourceHeaders: ['amount'],
    });
    expect(
      validateSchemaRecord({ amount: 'VOID' }, decimalSchema, { nullValues: ['VOID'] }).values,
    ).toEqual(['']);
    expect(validateSchemaRecord({ amount: '' }, decimalSchema).issues).toEqual([]);
    expect(
      validateSchemaRecord({ amount: '' }, decimalSchema, { blanks: true }).issues,
    ).toHaveLength(1);
  });

  it('loads schemas and distinguishes read, JSON, and semantic failures', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'input-schema-load-'));
    try {
      await writeFile(join(cwd, 'valid.json'), '{"id":{"type":"integer"}}');
      await writeFile(join(cwd, 'malformed.json'), '{');
      await writeFile(join(cwd, 'semantic.json'), '{"id":{"type":"money"}}');
      await expect(loadInputSchema('valid.json', cwd)).resolves.toBeInstanceOf(Map);
      await expect(loadInputSchema('missing.json', cwd)).rejects.toThrow('cannot read schema');
      await expect(loadInputSchema('malformed.json', cwd)).rejects.toThrow('invalid schema JSON');
      await expect(loadInputSchema('semantic.json', cwd)).rejects.toThrow('unsupported type');
    } finally {
      await rm(cwd, { recursive: true });
    }
  });

  it('validates column names, definitions, required flags, and unknown properties', () => {
    expect(() => parseInputSchema({ '': { type: 'text' } })).toThrow('name must not be empty');
    expect(() => parseInputSchema({ id: null })).toThrow('must be an object');
    expect(() => parseInputSchema({ id: { type: 1 } })).toThrow('unsupported type');
    expect(() => parseInputSchema({ id: { type: 'text', required: 'yes' } })).toThrow(
      'required must be boolean',
    );
    expect(() => parseInputSchema({ id: { type: 'text', extra: true } })).toThrow(
      'does not allow property extra',
    );
  });

  it('validates signed integers, booleans, numbers, and missing date formats', () => {
    const resolved = resolveInputSchema({
      schema: parseInputSchema({
        integer: { type: 'integer' },
        boolean: { type: 'boolean' },
        number: { type: 'number' },
      }),
      metadataHeaders: [],
      sourceHeaders: ['integer', 'boolean', 'number'],
    });
    expect(
      validateSchemaRecord({ integer: '+1', boolean: 'True', number: '1.5' }, resolved).values,
    ).toEqual(['1', 'True', '1.5']);
    expect(
      validateSchemaRecord({ integer: '-1', boolean: 'False', number: '-2' }, resolved).values,
    ).toEqual(['-1', 'False', '-2']);
    expect(
      validateSchemaRecord({ integer: 'x', boolean: 'maybe', number: 'x' }, resolved).issues.map(
        ({ code }) => code,
      ),
    ).toEqual(['invalid_integer', 'invalid_boolean', 'invalid_number']);
    expect(
      validateSchemaRecord(
        { integer: '9223372036854775808', boolean: ',,', number: '' },
        resolved,
      ).issues.map(({ code }) => code),
    ).toEqual(['invalid_integer']);
    expect(
      validateSchemaRecord(
        { integer: '-9223372036854775809', boolean: 'True', number: '1' },
        resolved,
      ).issues.map(({ code }) => code),
    ).toEqual(['invalid_integer']);

    const missingFormat = {
      headers: ['date'],
      columns: [{ type: 'date' as const, required: false }],
    };
    expect(
      validateSchemaRecord({ date: '2024-01-01' }, missingFormat).issues[0]?.message,
    ).toContain('schema format is missing');
  });

  it('validates date format tokens and complete calendar boundaries', () => {
    for (const definition of [
      { date: { type: 'date', format: 'yyyy-yyyy-MM-dd' } },
      { date: { type: 'date', format: 'yy-MM-dd' } },
      { date: { type: 'date', format: 'yyyy-MM' } },
      { date: { type: 'date', format: 'yyyy-MM-dd HH' } },
      { datetime: { type: 'datetime', format: 'yyyy-MM-dd' } },
    ]) {
      expect(() => parseInputSchema(definition)).toThrow();
    }

    const schema = resolveInputSchema({
      schema: parseInputSchema({
        date: { type: 'date', format: 'yyyy.MM.dd' },
        datetime: { type: 'datetime', format: 'dd/MM/yyyy HH:mm:ss' },
      }),
      metadataHeaders: [],
      sourceHeaders: ['date', 'datetime'],
    });
    expect(
      validateSchemaRecord({ date: '2000.02.29', datetime: '29/02/2024 23:59:59' }, schema).values,
    ).toEqual(['2000-02-29', '2024-02-29 23:59:59']);
    for (const record of [
      { date: '1900.02.29', datetime: '01/01/2024 00:00:00' },
      { date: '2024.13.01', datetime: '01/01/2024 00:00:00' },
      { date: '2024.04.31', datetime: '01/01/2024 00:00:00' },
      { date: '2024-01-01', datetime: '01/01/2024 00:00:00' },
      { date: '2024.01.01', datetime: '01/01/2024 24:60:60' },
    ]) {
      expect(validateSchemaRecord(record, schema).issues).not.toEqual([]);
    }
  });
});
