import { describe, expect, it } from 'vitest';

import {
  cleanRows,
  inferCsvValue,
  joinCsvTables,
  parseCsv,
  parseCsvObjects,
  parseCsvStream,
  sortRows,
  stackCsvTables,
} from '../../src/index.js';

const bytes = async function* (text: string): AsyncIterable<Uint8Array> {
  for (const byte of Buffer.from(text)) yield Uint8Array.of(byte);
};

const collect = async (text: string, options: Parameters<typeof parseCsv>[1] = {}) => {
  const rows = [];
  for await (const row of parseCsvStream(bytes(text), options)) rows.push(row);
  return rows;
};

describe('public CSV data preservation', () => {
  it.each(['"a"b,c\n', '"a,b"x,c\n', '"a""b"x,c\n', '"a\r\nb"x,c\r\n'])(
    'matches buffered non-strict parsing for trailing quoted-field text %j',
    async (input) => {
      await expect(collect(input)).resolves.toEqual(parseCsv(input));
    },
  );

  it.each([
    { doubleQuote: false },
    { escape: '\\' },
    { skipInitialSpace: true },
    { maxFieldSize: 20 },
  ])('preserves a non-initial BOM as field data with %j', async (options) => {
    const input = '\uFEFFheader\n\uFEFFvalue\n';
    expect(parseCsv(input, options)).toEqual([['header'], ['\uFEFFvalue']]);
    await expect(collect(input, options)).resolves.toEqual([['header'], ['\uFEFFvalue']]);
  });

  it('rejects overlong join rows instead of discarding their unlabelled cells', () => {
    expect(() =>
      joinCsvTables(
        { headers: ['id'], rows: [['1', 'extra']] },
        { headers: ['id', 'score'], rows: [['1', '30']] },
        { leftKey: 'id' },
      ),
    ).toThrow('row 1 contains 2 cells for 1 headers');
  });
  it.each([undefined, false, true])(
    'honors normalizeLineEndings=%s',
    async (normalizeLineEndings) => {
      const input = '\uFEFFname,note\r\nAda,"first\r\nsecond\rthird"\r\n';
      const expected = [
        ['name', 'note'],
        ['Ada', normalizeLineEndings ? 'first\nsecond\nthird' : 'first\r\nsecond\rthird'],
      ];
      expect(parseCsv(input, { normalizeLineEndings })).toEqual(expected);
      await expect(collect(input, { normalizeLineEndings })).resolves.toEqual(expected);
    },
  );

  it.each([{}, { doubleQuote: false }, { quoteMode: 'none' as const }])(
    'retains all records with mixed record delimiters %j',
    async (options) => {
      const input = 'id,name\r\n1,Ada\n2,Grace\r3,Linus\r\n';
      const expected = [
        ['id', 'name'],
        ['1', 'Ada'],
        ['2', 'Grace'],
        ['3', 'Linus'],
      ];
      expect(parseCsv(input, options)).toEqual(expected);
      await expect(collect(input, options)).resolves.toEqual(expected);
    },
  );

  it('honors disabled double-quote escaping across byte boundaries', async () => {
    const input = '"a""b",c\n';
    const options = { doubleQuote: false };
    expect(parseCsv(input, options)).toEqual([['a"b"', 'c']]);
    await expect(collect(input, options)).resolves.toEqual([['a"b"', 'c']]);
  });

  it.each(['right', 'full'] as const)('preserves unmatched right keys in %s joins', (kind) => {
    expect(
      joinCsvTables(
        { headers: ['name', 'id'], rows: [['Ada', '1']] },
        { headers: ['right_id', 'score'], rows: [['2', '30']] },
        { leftKey: 'id', rightKey: 'right_id', kind },
      ).rows.at(-1),
    ).toEqual(['', '2', '30']);
  });

  it('pads ragged join records to avoid shifting right-hand values into left columns', () => {
    expect(
      joinCsvTables(
        { headers: ['id', 'name'], rows: [['1']] },
        { headers: ['id', 'score'], rows: [['1', '30']] },
        { leftKey: 'id' },
      ),
    ).toEqual({ headers: ['id', 'name', 'score'], rows: [['1', '', '30']] });
  });

  it('retains positional duplicate headers when stacking identical schemas', () => {
    const table = { headers: ['id', 'id'], rows: [['1', '2']] };
    expect(stackCsvTables([table, table])).toEqual({
      headers: ['id', 'id'],
      rows: [
        ['1', '2'],
        ['1', '2'],
      ],
    });
  });

  it('rejects ambiguous duplicate column names in a union stack', () => {
    expect(() =>
      stackCsvTables([{ headers: ['id', 'id'], rows: [['1', '2']] }], { mode: 'union' }),
    ).toThrow('Union stacks require unique column names');
  });

  it.each(['strict', 'union'] as const)('rejects overlong rows in a %s stack', (mode) => {
    expect(() => stackCsvTables([{ headers: ['id'], rows: [['1', 'extra']] }], { mode })).toThrow(
      'row 1 contains 2 cells for 1 headers',
    );
  });

  it('finds row widths without depending on the engine argument-count limit', () => {
    const count = 150_000;
    const rows = Array.from({ length: count }, () => ['x']);
    rows[count - 1] = ['x', 'y'];
    const cleaned = cleanRows(rows);
    expect(cleaned).toHaveLength(count);
    expect(cleaned[0]).toEqual(['x', '']);
    expect(cleaned.at(-1)).toEqual(['x', 'y']);
    const objects = parseCsvObjects('x\n'.repeat(count), { header: false });
    expect(objects).toHaveLength(count);
    expect(objects.at(-1)).toEqual({ '1': 'x' });
  });

  it('sorts large integers and close decimals without rounding their comparison', () => {
    const values = [
      '9007199254740993',
      '9007199254740992',
      '1.0000000000000000000000000002',
      '1.0000000000000000000000000001',
      '-9007199254740992',
      '-9007199254740993',
    ];
    expect(
      sortRows(
        { headers: ['value'], rows: values.map((value) => [value]) },
        { column: 'value', numeric: true },
      ).rows.flat(),
    ).toEqual([
      '-9007199254740993',
      '-9007199254740992',
      '1.0000000000000000000000000001',
      '1.0000000000000000000000000002',
      '9007199254740992',
      '9007199254740993',
    ]);
  });

  it('preserves JavaScript numeric sorting for blank and radix-prefixed cells', () => {
    const values = ['0x10', '  ', '2', '-2', '0b11', '0o10'];
    expect(
      sortRows(
        { headers: ['value'], rows: values.map((value) => [value]) },
        { column: 'value', numeric: true },
      ).rows.flat(),
    ).toEqual(['-2', '  ', '2', '0b11', '0o10', '0x10']);
  });

  it('sorts fraction-only and signed-zero spellings stably by their exact value', () => {
    const values = ['.75', '0.7500', '.5', '-.5', '-0', '0e2', '-.75'];
    expect(
      sortRows(
        { headers: ['value'], rows: values.map((value) => [value]) },
        { column: 'value', numeric: true },
      ).rows.flat(),
    ).toEqual(['-.75', '-.5', '-0', '0e2', '.5', '.75', '0.7500']);
  });

  it('rejects dates that normalize into a different calendar day', () => {
    expect(
      ['2024-02-29', '2024-02-30', '2023-02-29', '2024-04-31', '2024-02-30T12:00:00Z'].map(
        inferCsvValue,
      ),
    ).toEqual(['date', 'text', 'text', 'text', 'text']);
  });
});
