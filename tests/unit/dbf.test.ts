import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { readDbfTable } from '@adapters/dbf';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('DBF adapter', () => {
  it('rejects stdin because dbfread requires a filename', async () => {
    await expect(readDbfTable(undefined, process.cwd())).rejects.toThrow(
      'ValueError: DBF files can not be converted from stdin. You must pass a filename.',
    );
    await expect(readDbfTable('-', process.cwd())).rejects.toThrow(
      'ValueError: DBF files can not be converted from stdin. You must pass a filename.',
    );
  });

  it('rejects truncated DBF headers', async () => {
    const file = await writeDbfBytes(Buffer.alloc(32), 'truncated.dbf');

    await expect(readDbfTable(file.path, file.directory)).rejects.toThrow('Invalid DBF file');

    const zeroLengthRecord = Buffer.alloc(33);
    zeroLengthRecord.writeUInt16LE(33, 8);
    zeroLengthRecord[32] = 0x0d;
    const secondFile = await writeDbfBytes(zeroLengthRecord, 'zero-record.dbf');
    await expect(readDbfTable(secondFile.path, secondFile.directory)).rejects.toThrow(
      'Invalid DBF file',
    );
  });

  it('reads legacy field values with dbfread-compatible coercion', async () => {
    const integer = Buffer.alloc(4);
    integer.writeInt32LE(42);
    const negativeInteger = Buffer.alloc(4);
    negativeInteger.writeInt32LE(-7);
    const zeroInteger = Buffer.alloc(4);
    const file = await writeDbf(
      [
        { name: 'name', type: 'C', length: 8 },
        { name: 'amount', type: 'N', length: 12, decimals: 4 },
        { name: 'floaty', type: 'F', length: 10, decimals: 3 },
        { name: 'active', type: 'L', length: 1 },
        { name: 'day', type: 'D', length: 8 },
        { name: 'count', type: 'I', length: 4 },
      ],
      [
        { values: ['  Alice', '+001.2300', '2', 'T', '20240229', integer] },
        { values: ['Bob', '1,50', '1e3', 'n', '00000000', negativeInteger] },
        { values: ['Cara', '*****', '0.010**', '?', '        ', zeroInteger] },
        { values: ['Dan', '-0007', '-3.5', 'y', '20000101', zeroInteger] },
        { values: ['Eve', '0000', '4.25', 'f', '19991231', zeroInteger] },
      ],
    );

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['name', 'amount', 'floaty', 'active', 'day', 'count'],
      rows: [
        ['  Alice', '1.23', '2.0', 'True', '2024-02-29', '42'],
        ['Bob', '1.5', '1000.0', 'False', '', '-7'],
        ['Cara', '', '0.01', '', '', '0'],
        ['Dan', '-7', '-3.5', 'True', '2000-01-01', '0'],
        ['Eve', '0', '4.25', 'False', '1999-12-31', '0'],
      ],
    });
  });

  it('scans records through EOF instead of trusting stale header counts', async () => {
    const file = await writeDbf(
      [{ name: 'name', type: 'C', length: 5 }],
      [
        { values: ['first'] },
        { marker: 0x2a, values: ['gone'] },
        { marker: 0x00, values: ['skip'] },
        { values: ['last'] },
      ],
      { headerRecordCount: 1 },
    );

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['name'],
      rows: [['first'], ['last']],
    });
  });

  it('uses the high length byte for character fields larger than 255 bytes', async () => {
    const file = await writeDbf(
      [
        { name: 'wide_column', type: 'C', length: 260 },
        { name: 'tail', type: 'C', length: 4 },
      ],
      [{ values: ['wide', 'end'] }],
    );

    await expect(readDbfTable('test.dbf', file.directory)).resolves.toEqual({
      headers: ['wide_column', 'tail'],
      rows: [['wide', 'end']],
    });
  });

  it('supports dbfread primitive extension field types without dropping columns', async () => {
    const double = Buffer.alloc(8);
    double.writeDoubleLE(1.5);
    const plus = Buffer.alloc(4);
    plus.writeInt32LE(-7);
    const timestamp = Buffer.alloc(8);
    timestamp.writeUInt32LE(2_458_851, 0);
    timestamp.writeUInt32LE(3_723_123, 4);
    const currency = Buffer.alloc(8);
    currency.writeBigInt64LE(9_007_199_254_740_991n);
    const vfpDouble = Buffer.alloc(8);
    vfpDouble.writeDoubleLE(2);
    const zeroDouble = Buffer.alloc(8);
    const zeroInteger = Buffer.alloc(4);
    const blankTimestamp = Buffer.alloc(8, 0x20);
    const zeroTimestamp = Buffer.alloc(8);
    const negativeCurrency = Buffer.alloc(8);
    negativeCurrency.writeBigInt64LE(-1n);
    const wholeCurrency = Buffer.alloc(8);
    wholeCurrency.writeBigInt64LE(10_000n);
    const fractionalDouble = Buffer.alloc(8);
    fractionalDouble.writeDoubleLE(3.5);
    const file = await writeDbf(
      [
        { name: 'varchar', type: 'V', length: 6 },
        { name: 'double', type: 'O', length: 8 },
        { name: 'plus', type: '+', length: 4 },
        { name: 'at', type: '@', length: 8 },
        { name: 'raw', type: '0', length: 2 },
        { name: 'money', type: 'Y', length: 8 },
        { name: 'vfpdouble', type: 'B', length: 8 },
      ],
      [
        {
          values: [' hi', double, plus, timestamp, Buffer.from([0x41, 0x5c]), currency, vfpDouble],
        },
        {
          values: [
            '',
            zeroDouble,
            zeroInteger,
            blankTimestamp,
            Buffer.from([0x27, 0x22]),
            negativeCurrency,
            zeroDouble,
          ],
        },
        {
          values: [
            'last',
            double,
            plus,
            zeroTimestamp,
            Buffer.alloc(2),
            wholeCurrency,
            fractionalDouble,
          ],
        },
      ],
      { version: 0x30 },
    );

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['varchar', 'double', 'plus', 'at', 'raw', 'money', 'vfpdouble'],
      rows: [
        [' hi', '1.5', '-7', '2020-01-02T01:02:03.123000', "b'A\\\\'", '900719925474.0991', '2.0'],
        ['', '0.0', '0', '', "b'\\'\"'", '-0.0001', '0.0'],
        ['last', '1.5', '-7', '', "b'\\x00\\x00'", '1', '3.5'],
      ],
    });
  });

  it('formats floating-point edge values deterministically', async () => {
    const doubles = [
      -0,
      1e-7,
      1e16,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ].map((value) => {
      const buffer = Buffer.alloc(8);
      buffer.writeDoubleLE(value);
      return buffer;
    });
    const file = await writeDbf(
      [
        { name: 'negative', type: 'O', length: 8 },
        { name: 'tiny', type: 'O', length: 8 },
        { name: 'huge', type: 'O', length: 8 },
        { name: 'nan', type: 'O', length: 8 },
        { name: 'posinf', type: 'O', length: 8 },
        { name: 'neginf', type: 'O', length: 8 },
        { name: 'floatnan', type: 'F', length: 8 },
      ],
      [{ values: [...doubles, 'nan'] }],
    );

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['negative', 'tiny', 'huge', 'nan', 'posinf', 'neginf', 'floatnan'],
      rows: [['-0.0', '1e-07', '1e+16', 'nan', 'inf', '-inf', 'nan']],
    });
  });

  it('rejects illegal logical values like dbfread', async () => {
    const file = await writeDbf([{ name: 'active', type: 'L', length: 1 }], [{ values: ['!'] }]);

    await expect(readDbfTable(file.path, file.directory)).rejects.toThrow(
      "ValueError: Illegal value for logical field: b'!'",
    );
  });

  it('validates field descriptors like dbfread', async () => {
    const invalidInteger = await writeDbf(
      [{ name: 'bad', type: 'I', length: 3 }],
      [{ values: ['bad'] }],
    );
    await expect(readDbfTable(invalidInteger.path, invalidInteger.directory)).rejects.toThrow(
      'ValueError: Field type I must have length 4 (was 3)',
    );

    const invalidLogical = await writeDbf(
      [{ name: 'bad', type: 'L', length: 2 }],
      [{ values: ['!!'] }],
    );
    await expect(readDbfTable(invalidLogical.path, invalidLogical.directory)).rejects.toThrow(
      'ValueError: Field type L must have length 1 (was 2)',
    );

    const unknown = await writeDbf([{ name: 'bad', type: 'X', length: 1 }], [{ values: ['x'] }]);
    await expect(readDbfTable(unknown.path, unknown.directory)).rejects.toThrow(
      "ValueError: Unknown field type: 'X'",
    );
  });

  it('rejects invalid numeric values after accepting star padding', async () => {
    const file = await writeDbf([{ name: 'amount', type: 'N', length: 8 }], [{ values: ['bad'] }]);

    await expect(readDbfTable(file.path, file.directory)).rejects.toThrow(
      "ValueError: could not convert string to float: b'bad'",
    );
  });

  it('rejects every non-null malformed date and preserves byte diagnostics', async () => {
    const invalidCalendarDate = await writeDbf(
      [{ name: 'day', type: 'D', length: 8 }],
      [{ values: ['20230229'] }],
    );
    await expect(
      readDbfTable(invalidCalendarDate.path, invalidCalendarDate.directory),
    ).rejects.toThrow("ValueError: invalid date b'20230229'");

    const invalidBytes = await writeDbf(
      [{ name: 'day', type: 'D', length: 8 }],
      [{ values: [Buffer.from([0x31, 0x5c, 0x27, 0x32, 0x01, 0x33, 0x34, 0x35])] }],
    );
    await expect(readDbfTable(invalidBytes.path, invalidBytes.directory)).rejects.toThrow(
      /ValueError: invalid date b"/,
    );

    const zeroYear = await writeDbf(
      [{ name: 'day', type: 'D', length: 8 }],
      [{ values: ['00000101'] }],
    );
    await expect(readDbfTable(zeroYear.path, zeroYear.directory)).rejects.toThrow(
      "ValueError: invalid date b'00000101'",
    );
  });

  it('reads Visual FoxPro datetime, double, integer, and Unicode text fields', async () => {
    const timestamp = Buffer.alloc(8);
    timestamp.writeUInt32LE(2_458_851, 0);
    timestamp.writeUInt32LE(11_045_000, 4);
    const amount = Buffer.alloc(8);
    amount.writeDoubleLE(12.5);
    const count = Buffer.alloc(4);
    count.writeInt32LE(7);
    const file = await writeDbf(
      [
        { name: 'name', type: 'C', length: 20 },
        { name: 'created', type: 'T', length: 8 },
        { name: 'amount', type: 'B', length: 8 },
        { name: 'count', type: 'I', length: 4 },
      ],
      [{ values: ['Málaga', timestamp, amount, count] }],
      { version: 0x30 },
    );

    await expect(readDbfTable(file.path, file.directory, 'utf-8')).resolves.toEqual({
      headers: ['name', 'created', 'amount', 'count'],
      rows: [['Málaga', '2020-01-02T03:04:05', '12.5', '7']],
    });
  });

  it('keeps memo and primitive extension fields in descriptor order', async () => {
    const sequence = Buffer.alloc(4);
    sequence.writeInt32LE(-7);
    const double = Buffer.alloc(8);
    double.writeDoubleLE(1.5);
    const file = await writeDbf(
      [
        { name: 'memo', type: 'M', length: 10 },
        { name: 'binary', type: 'B', length: 10 },
        { name: 'sequence', type: '+', length: 4 },
        { name: 'double', type: 'O', length: 8 },
        { name: 'varchar', type: 'V', length: 6 },
        { name: 'raw', type: '0', length: 2 },
      ],
      [
        {
          values: ['1', '2', sequence, double, 'tail', Buffer.from([0x00, 0xff])],
        },
      ],
      { version: 0x8b },
    );
    await writeDbase4MemoBlocks(file.directory, [
      { index: 1, data: Buffer.from('memo text') },
      { index: 2, data: Buffer.from([0x00, 0xff]) },
    ]);

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['memo', 'binary', 'sequence', 'double', 'varchar', 'raw'],
      rows: [['memo text', "b'\\x00\\xff'", '-7', '1.5', 'tail', "b'\\x00\\xff'"]],
    });
  });

  it('reads memo-backed DBFs through the extended adapter', async () => {
    const memoIndex = Buffer.alloc(4);
    memoIndex.writeUInt32LE(1);
    const timestamp = Buffer.alloc(8);
    timestamp.writeUInt32LE(2_458_851, 0);
    timestamp.writeUInt32LE(11_045_000, 4);
    const amount = Buffer.alloc(8);
    amount.writeDoubleLE(12.5);
    const integer = Buffer.alloc(4);
    integer.writeInt32LE(7);
    const emptyMemo = Buffer.alloc(4);
    const emptyTimestamp = Buffer.alloc(8, 0x20);
    const wholeAmount = Buffer.alloc(8);
    wholeAmount.writeDoubleLE(2);
    const negativeInteger = Buffer.alloc(4);
    negativeInteger.writeInt32LE(-1);
    const file = await writeDbf(
      [
        { name: 'memo', type: 'M', length: 4 },
        { name: 'name', type: 'C', length: 8 },
        { name: 'number', type: 'N', length: 8 },
        { name: 'active', type: 'L', length: 1 },
        { name: 'day', type: 'D', length: 8 },
        { name: 'created', type: 'T', length: 8 },
        { name: 'amount', type: 'B', length: 8 },
        { name: 'count', type: 'I', length: 4 },
      ],
      [
        { values: [memoIndex, 'text', '3.5', 'T', '20200102', timestamp, amount, integer] },
        {
          values: [
            emptyMemo,
            '',
            '',
            'F',
            '        ',
            emptyTimestamp,
            wholeAmount,
            negativeInteger,
          ],
        },
      ],
      { version: 0x30 },
    );
    await writeVfpMemo(file.directory, 'memo text');

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['memo', 'name', 'number', 'active', 'day', 'created', 'amount', 'count'],
      rows: [
        ['memo text', 'text', '3.5', 'True', '2020-01-02', '2020-01-02T03:04:05', '12.5', '7'],
        ['', '', '', 'False', '', '', '2.0', '-1'],
      ],
    });
  });

  it('finds case-insensitive memo sidecars and preserves binary Visual FoxPro memo values', async () => {
    const textIndex = Buffer.alloc(4);
    textIndex.writeUInt32LE(1);
    const binaryIndex = Buffer.alloc(4);
    binaryIndex.writeUInt32LE(2);
    const emptyIndex = Buffer.alloc(4);
    const file = await writeDbf(
      [
        { name: 'memo', type: 'M', length: 4 },
        { name: 'tail', type: 'C', length: 4 },
      ],
      [
        { values: [textIndex, 'one'] },
        { values: [binaryIndex, 'two'] },
        { values: [emptyIndex, 'zero'] },
      ],
      { version: 0x30 },
    );
    await writeVfpMemoBlocks(
      file.directory,
      [
        { index: 1, type: 1, data: Buffer.from('memo text') },
        { index: 2, type: 2, data: Buffer.from([0x00, 0xff]) },
      ],
      'TEST.FPT',
    );

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['memo', 'tail'],
      rows: [
        ['memo text', 'one'],
        ["b'\\x00\\xff'", 'two'],
        ['', 'zero'],
      ],
    });
  });

  it('preserves Visual FoxPro object and picture memo fields as byte literals', async () => {
    const objectIndex = Buffer.alloc(4);
    objectIndex.writeUInt32LE(1);
    const pictureIndex = Buffer.alloc(4);
    pictureIndex.writeUInt32LE(2);
    const memoIndex = Buffer.alloc(4);
    memoIndex.writeUInt32LE(3);
    const emptyIndex = Buffer.alloc(4);
    const amount = Buffer.alloc(8);
    amount.writeDoubleLE(1.5);
    const emptyAmount = Buffer.alloc(8);
    emptyAmount.writeDoubleLE(2);
    const file = await writeDbf(
      [
        { name: 'object_data', type: 'G', length: 4 },
        { name: 'picture', type: 'P', length: 4 },
        { name: 'memo', type: 'M', length: 4 },
        { name: 'amount', type: 'B', length: 8 },
        { name: 'tail', type: 'C', length: 4 },
      ],
      [
        { values: [objectIndex, pictureIndex, memoIndex, amount, 'done'] },
        { values: [emptyIndex, emptyIndex, emptyIndex, emptyAmount, 'okay'] },
      ],
      { version: 0x30 },
    );
    await writeVfpMemoBlocks(file.directory, [
      { index: 1, type: 2, data: Buffer.from([0x00, 0x27, 0x5c, 0xff]) },
      { index: 2, type: 0, data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
      { index: 3, type: 1, data: Buffer.from('memo text') },
    ]);

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['object_data', 'picture', 'memo', 'amount', 'tail'],
      rows: [
        ['b"\\x00\'\\\\\\xff"', "b'\\x89PNG\\r\\n\\x1a\\n'", 'memo text', '1.5', 'done'],
        ['', '', '', '2.0', 'okay'],
      ],
    });
  });

  it('preserves dBase IV object and picture memo fields', async () => {
    const file = await writeDbf(
      [
        { name: 'object', type: 'G', length: 10 },
        { name: 'picture', type: 'P', length: 10 },
        { name: 'tail', type: 'C', length: 4 },
      ],
      [
        { values: ['1', '2', 'done'] },
        { marker: 0x2a, values: ['1', '2', 'gone'] },
        { values: ['0', '0', 'okay'] },
      ],
      { version: 0x8b },
    );
    await writeDbase4MemoBlocks(file.directory, [
      { index: 1, data: Buffer.from([0x00, 0x27, 0x5c, 0xff]) },
      { index: 2, data: Buffer.from([0x09, 0x0a, 0x0d, 0x1f, 0x41]) },
    ]);

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['object', 'picture', 'tail'],
      rows: [
        ['b"\\x00\'\\\\\\xff"', "b'\\t\\n\\r'", 'done'],
        ['', '', 'okay'],
      ],
    });
  });

  it('reads terminated and EOF-terminated dBase III binary memo fields', async () => {
    const file = await writeDbf(
      [
        { name: 'object', type: 'G', length: 10 },
        { name: 'picture', type: 'P', length: 10 },
      ],
      [{ values: ['1', '2'] }, { values: ['          ', Buffer.alloc(10)] }],
      { version: 0x83 },
    );
    await writeDbase3MemoBlocks(file.directory, [
      { index: 1, data: Buffer.from('OLE'), terminated: true },
      { index: 2, data: Buffer.from([0x09, 0x0a]), terminated: false },
    ]);

    await expect(readDbfTable(file.path, file.directory)).resolves.toEqual({
      headers: ['object', 'picture'],
      rows: [
        ["b'OLE'", "b'\\t\\n'"],
        ['', ''],
      ],
    });
  });

  it('reports missing memo files and malformed memo indices like dbfread', async () => {
    const missingMemo = await writeDbf(
      [{ name: 'object', type: 'G', length: 10 }],
      [{ values: ['1'] }],
      { version: 0x8b },
    );
    await expect(readDbfTable(missingMemo.path, missingMemo.directory)).rejects.toThrow(
      `MissingMemoFile: missing memo file for ${missingMemo.path}`,
    );

    const malformedIndex = await writeDbf(
      [{ name: 'object', type: 'G', length: 10 }],
      [{ values: ['not-int'] }],
      { version: 0x8b },
    );
    await writeDbase4MemoBlocks(malformedIndex.directory, []);
    await expect(readDbfTable(malformedIndex.path, malformedIndex.directory)).rejects.toThrow(
      "ValueError: Memo index is not an integer: b'not-int   '",
    );

    const truncatedMemo = await writeDbf(
      [{ name: 'object', type: 'G', length: 10 }],
      [{ values: ['9'] }],
      { version: 0x8b },
    );
    await writeDbase4MemoBlocks(truncatedMemo.directory, []);
    await expect(readDbfTable(truncatedMemo.path, truncatedMemo.directory)).rejects.toThrow(
      'error: unpack requires a buffer of 8 bytes',
    );

    const truncatedVfpHeader = await writeDbf(
      [{ name: 'object', type: 'G', length: 4 }],
      [{ values: [Buffer.from([9, 0, 0, 0])] }],
      { version: 0x30 },
    );
    await writeVfpMemoBlocks(truncatedVfpHeader.directory, []);
    await expect(
      readDbfTable(truncatedVfpHeader.path, truncatedVfpHeader.directory),
    ).rejects.toThrow('error: unpack requires a buffer of 8 bytes');

    const truncatedVfpData = await writeDbf(
      [{ name: 'object', type: 'G', length: 4 }],
      [{ values: [Buffer.from([1, 0, 0, 0])] }],
      { version: 0x30 },
    );
    await writeVfpMemoBlocks(truncatedVfpData.directory, [
      { index: 1, type: 2, data: Buffer.alloc(600, 0x41) },
    ]);
    await expect(readDbfTable(truncatedVfpData.path, truncatedVfpData.directory)).rejects.toThrow(
      'OSError: EOF reached while reading memo',
    );
  });
});

type TestDbfField = {
  name: string;
  type: string;
  length: number;
  decimals?: number;
};

type TestDbfRow = {
  marker?: number;
  values: Array<string | Buffer>;
};

type TestDbfOptions = {
  version?: number;
  headerRecordCount?: number;
};

const writeDbf = async (
  fields: readonly TestDbfField[],
  rows: readonly TestDbfRow[],
  options: TestDbfOptions = {},
): Promise<{ directory: string; path: string }> => {
  const headerLength = 32 + fields.length * 32 + 1;
  const recordLength = 1 + fields.reduce((sum, field) => sum + field.length, 0);
  const buffer = Buffer.alloc(headerLength + rows.length * recordLength + 1, 0);
  buffer[0] = options.version ?? 0x03;
  buffer[1] = 126;
  buffer[2] = 7;
  buffer[3] = 9;
  buffer.writeUInt32LE(options.headerRecordCount ?? rows.length, 4);
  buffer.writeUInt16LE(headerLength, 8);
  buffer.writeUInt16LE(recordLength, 10);

  fields.forEach((field, index) => {
    const offset = 32 + index * 32;
    buffer.write(field.name, offset, Math.min(Buffer.byteLength(field.name), 11), 'ascii');
    buffer.write(field.type, offset + 11, 1, 'ascii');
    buffer[offset + 16] = field.length & 0xff;
    buffer[offset + 17] = field.type === 'C' ? field.length >> 8 : (field.decimals ?? 0);
  });
  buffer[headerLength - 1] = 0x0d;

  rows.forEach((row, rowIndex) => {
    let offset = headerLength + rowIndex * recordLength;
    buffer.fill(0x20, offset, offset + recordLength);
    buffer[offset] = row.marker ?? 0x20;
    offset += 1;
    row.values.forEach((value, fieldIndex) => {
      const fieldLength = fields[fieldIndex]?.length ?? 0;
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
      bytes.copy(buffer, offset, 0, Math.min(fieldLength, bytes.length));
      offset += fieldLength;
    });
  });
  buffer[buffer.length - 1] = 0x1a;

  return await writeDbfBytes(buffer, 'test.dbf');
};

const writeDbfBytes = async (
  buffer: Buffer,
  filename: string,
): Promise<{ directory: string; path: string }> => {
  const directory = await mkdtemp(join(tmpdir(), 'simple-csv-tools-dbf-'));
  temporaryDirectories.push(directory);
  const path = join(directory, filename);
  await writeFile(path, buffer);
  return { directory, path };
};

const writeVfpMemo = async (directory: string, text: string): Promise<void> => {
  await writeVfpMemoBlocks(directory, [{ index: 1, type: 1, data: Buffer.from(text) }]);
};

type TestVfpMemoBlock = {
  index: number;
  type: number;
  data: Buffer;
};

const writeVfpMemoBlocks = async (
  directory: string,
  blocks: readonly TestVfpMemoBlock[],
  filename = 'test.fpt',
): Promise<void> => {
  const lastIndex = Math.max(1, ...blocks.map((block) => block.index));
  const buffer = Buffer.alloc((lastIndex + 1) * 512);
  buffer.writeUInt32BE(lastIndex + 1, 0);
  buffer.writeUInt16BE(512, 6);
  for (const block of blocks) {
    const offset = block.index * 512;
    buffer.writeUInt32BE(block.type, offset);
    buffer.writeUInt32BE(block.data.length, offset + 4);
    block.data.copy(buffer, offset + 8);
  }
  await writeFile(join(directory, filename), buffer);
};

type TestDbaseMemoBlock = {
  index: number;
  data: Buffer;
};

const writeDbase4MemoBlocks = async (
  directory: string,
  blocks: readonly TestDbaseMemoBlock[],
): Promise<void> => {
  const lastIndex = Math.max(1, ...blocks.map((block) => block.index));
  const buffer = Buffer.alloc((lastIndex + 1) * 512);
  buffer.writeUInt32LE(512, 4);
  for (const block of blocks) {
    const offset = block.index * 512;
    buffer.writeUInt32LE(0x0008ffff, offset);
    buffer.writeUInt32LE(block.data.length, offset + 4);
    block.data.copy(buffer, offset + 8);
  }
  await writeFile(join(directory, 'test.dbt'), buffer);
};

type TestDbase3MemoBlock = {
  terminated: boolean;
} & TestDbaseMemoBlock;

const writeDbase3MemoBlocks = async (
  directory: string,
  blocks: readonly TestDbase3MemoBlock[],
): Promise<void> => {
  const length = Math.max(
    512,
    ...blocks.map((block) => block.index * 512 + block.data.length + (block.terminated ? 1 : 0)),
  );
  const buffer = Buffer.alloc(length);
  for (const block of blocks) {
    const offset = block.index * 512;
    block.data.copy(buffer, offset);
    if (block.terminated) {
      buffer[offset + block.data.length] = 0x1a;
    }
  }
  await writeFile(join(directory, 'test.dbt'), buffer);
};
