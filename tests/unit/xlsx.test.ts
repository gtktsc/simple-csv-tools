import { deflateRawSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { readXlsxWorkbook } from '@adapters/xlsx';

describe('XLSX adapter', () => {
  it('reads workbook metadata, relationship targets, rich strings, styles, and typed cells', async () => {
    const input = workbookArchive({
      workbook: `<workbook xmlns:r="relationships"><workbookPr date1904="true"/><bookViews><workbookView activeTab="1"/></bookViews><sheets>
        <sheet name="Data &amp; &#x41;" r:id="r1"/><sheet name="Second" r:id="r2"/><sheet name="Fallback"/>
      </sheets></workbook>`,
      relationships: `<Relationships><Relationship Id="r1" Target="/xl/worksheets/sheet1.xml"/>
        <Relationship Id="r2" Target="xl/worksheets/sheet2.xml"/><Relationship Id="ignored"/></Relationships>`,
      sharedStrings: `<sst><si><t>Hello &amp; &#65;</t></si><si><r><t>rich </t></r><r><t>&lt;x&gt;</t></r></si></sst>`,
      styles: stylesXml(),
      sheets: {
        'xl/worksheets/sheet1.xml': `<worksheet><dimension ref="A1:H4"/><sheetData>
          <row r="1">
            <c r="A1" t="inlineStr"><is><t>inline &#x1F600;</t></is></c>
            <c r="B1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c>
            <c r="D1" t="b"><v>2</v></c><c r="E1"><v>-0.0</v></c><c r="F1"><v>2.0</v></c>
            <c r="G1" t="str"><v>cached</v></c><c r="H1" t="e"><v>#DIV/0!</v></c>
          </row>
          <row><c t="inlineStr"><is><t>implicit</t></is></c><c t="b"><v>0</v></c></row>
          <row r="4"><c r="A4" s="1"><v>1</v></c><c r="B4" s="2"><v>1.5</v></c>
            <c r="C4" s="3"><v>0.5000014236111111</v></c><c r="I4"><v>outside</v></c></row>
          <row r="5"><c r="A5"><v>outside-row</v></c></row>
        </sheetData><extLst/></worksheet>`,
        'xl/worksheets/sheet2.xml': `<worksheet><dimension ref="A1"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>second</t></is></c></row></sheetData></worksheet>`,
        'xl/worksheets/sheet3.xml': `<worksheet><sheetData><row r="3"><c t="inlineStr"><is><t>fallback</t></is></c></row></sheetData></worksheet>`,
      },
      deflatedMembers: new Set(['xl/worksheets/sheet1.xml']),
    });

    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input })).resolves.toEqual({
      activeSheetIndex: 1,
      unsupportedExtension: true,
      sheets: [
        {
          name: 'Data & A',
          rows: [
            ['inline 😀', 'Hello & A', 'rich <x>', 'True', '-0.0', '2.0', 'cached', '#DIV/0!'],
            ['implicit', 'False', '', '', '', '', '', ''],
            ['', '', '', '', '', '', '', ''],
            ['1904-01-02', '1904-01-02 12:00:00', '12:00:00.123000', '', '', '', '', ''],
          ],
        },
        { name: 'Second', rows: [['second']] },
        { name: 'Fallback', rows: [[], [], ['fallback']] },
      ],
    });
  });

  it('trusts declared dimensions unless reset, while preserving self-closing blank cells', async () => {
    const sheet = `<worksheet><dimension ref="A1:B1"/><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1" t="inlineStr"><is><t>b</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>after</t></is></c><c r="C2"/></row>
    </sheetData></worksheet>`;
    const input = singleSheetArchive(sheet);

    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input }),
    ).resolves.toMatchObject({
      sheets: [{ rows: [['a', 'b']] }],
    });
    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input, resetDimensions: true }),
    ).resolves.toMatchObject({
      sheets: [
        {
          rows: [
            ['a', 'b'],
            ['after', '', ''],
          ],
        },
      ],
    });

    const a1Input = singleSheetArchive(
      `<worksheet><dimension ref="A1"/><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c></row>
      <row r="2"><c r="B2" t="inlineStr"><is><t>kept</t></is></c></row>
    </sheetData></worksheet>`,
      { activeTab: '-1' },
    );
    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: a1Input }),
    ).resolves.toMatchObject({
      activeSheetIndex: undefined,
      unsupportedExtension: false,
      sheets: [{ rows: [['a'], ['', 'kept']] }],
    });
  });

  it('matches openpyxl date, time, and elapsed-time conversion boundaries', async () => {
    const input = workbookArchive({
      workbook: `<workbook><sheets><sheet name="dates" r:id="r1"/></sheets></workbook>`,
      relationships: `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>`,
      styles: stylesXml(),
      sheets: {
        'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1">
          <c r="A1" s="1"><v>0</v></c><c r="B1" s="1"><v>1</v></c><c r="C1" s="1"><v>60</v></c>
          <c r="D1" s="2"><v>1</v></c><c r="E1" s="3"><v>0.5000014236111111</v></c>
          <c r="F1" s="4"><v>0.5</v></c><c r="G1" s="5"><v>43831</v></c>
          <c r="H1" s="1"><v>not-a-number</v></c>
          <c r="I1" s="1"><v>1.5</v></c><c r="J1" s="3"><v>1.5</v></c>
          <c r="K1" t="b"/><c r="L1"><v>not-a-number</v></c><c r="M1"><v>-0e0</v></c>
          <c r="N1" s="8"><v>1.5</v></c><c r="O1" s="8"><v>-0.5</v></c>
          <c r="P1" s="9"><v>2.5000014236111111</v></c><c r="Q1" s="10"><v>1.5</v></c>
          <c r="R1" s="8"><v>5.787037037037037e-09</v></c>
          <c r="S1" s="8"><v>1.736111111111111e-08</v></c>
        </row></sheetData></worksheet>`,
      },
    });

    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input }),
    ).resolves.toMatchObject({
      sheets: [
        {
          rows: [
            [
              '00:00:00',
              '1900-01-01',
              '1900-02-28',
              '1900-01-01',
              '12:00:00.123000',
              '12:00:00',
              '43831',
              'not-a-number',
              '1900-01-01 12:00:00',
              '1900-01-01 12:00:00',
              '',
              'not-a-number',
              '-0.0',
              '1 day, 12:00:00',
              '-1 day, 12:00:00',
              '2 days, 12:00:00.123000',
              '1 day, 12:00:00',
              '0:00:00',
              '0:00:00.002000',
            ],
          ],
        },
      ],
    });
  });

  it('preserves sheet titles while tolerating optional metadata and malformed dimensions', async () => {
    const input = workbookArchive({
      workbook: `<workbook><workbookPr date1904="false"/><workbookView activeTab="bad"/>
        <sheets><sheet name="../raw" r:id="r1"/></sheets></workbook>`,
      relationships: `<Relationships><Relationship Id="r1" Target="worksheets/../worksheets/sheet1.xml"/></Relationships>`,
      styles: `<styleSheet><numFmts><numFmt numFmtId="169"/></numFmts></styleSheet>`,
      sheets: {
        'xl/worksheets/sheet1.xml': `<worksheet><dimension ref="A0"/><sheetData>
          <row r="1"/><row r="2"><c r="A2" t="inlineStr"><is><t>kept</t></is></c></row>
        </sheetData></worksheet>`,
      },
    });

    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input })).resolves.toEqual({
      activeSheetIndex: undefined,
      unsupportedExtension: false,
      sheets: [{ name: '../raw', rows: [[], ['kept']] }],
    });
  });

  it('rejects out-of-range shared-string references like openpyxl', async () => {
    const input = workbookArchive({
      workbook: `<workbook><sheets><sheet name="Sheet" r:id="r1"/></sheets></workbook>`,
      relationships: `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>`,
      sharedStrings: `<sst><si><t>only</t></si></sst>`,
      sheets: {
        'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>99</v></c></row></sheetData></worksheet>`,
      },
    });

    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: input })).rejects.toThrow(
      'IndexError: list index out of range',
    );
  });

  it('reports malformed ZIP structures and missing workbook members', async () => {
    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: Buffer.from('no zip') }),
    ).rejects.toThrow('Invalid XLSX file');

    const central = zipFiles({ 'xl/workbook.xml': '<workbook/>' });
    const centralOffset = central.readUInt32LE(central.length - 6);
    central.writeUInt32LE(0, centralOffset);
    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: central })).rejects.toThrow(
      'Invalid XLSX central directory',
    );

    const local = zipFiles({ 'xl/workbook.xml': '<workbook/>' });
    local.writeUInt32LE(0, 0);
    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: local })).rejects.toThrow(
      'Invalid XLSX local header',
    );

    const invalidCrc = singleSheetArchive(
      `<worksheet><sheetData><row r="1"/></sheetData></worksheet>`,
    );
    const crcCentralOffset = invalidCrc.readUInt32LE(invalidCrc.length - 6);
    invalidCrc.writeUInt32LE(
      invalidCrc.readUInt32LE(crcCentralOffset + 16) ^ 0xffffffff,
      crcCentralOffset + 16,
    );
    await expect(readXlsxWorkbook('-', process.cwd(), { stdinBuffer: invalidCrc })).rejects.toThrow(
      "BadZipFile: Bad CRC-32 for file 'xl/workbook.xml'",
    );

    const unsupported = zipFiles({ bad: { text: 'data', compressionMethod: 12 } });
    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: unsupported }),
    ).rejects.toThrow('Unsupported XLSX compression method: 12');

    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: zipFiles({ unrelated: 'data' }) }),
    ).rejects.toThrow('Missing XLSX member: xl/workbook.xml');

    const trailingByte = Buffer.concat([
      singleSheetArchive(`<worksheet><sheetData><row r="1"/></sheetData></worksheet>`),
      Buffer.from([0]),
    ]);
    await expect(
      readXlsxWorkbook('-', process.cwd(), { stdinBuffer: trailingByte }),
    ).resolves.toMatchObject({
      sheets: [{ rows: [[]] }],
    });
  });
});

type WorkbookArchiveOptions = {
  workbook: string;
  relationships: string;
  sheets: Record<string, string>;
  sharedStrings?: string;
  styles?: string;
  deflatedMembers?: ReadonlySet<string>;
};

const workbookArchive = (options: WorkbookArchiveOptions): Buffer => {
  const files: Record<string, ZipFile> = {
    'xl\\workbook.xml': options.workbook,
    'xl/_rels/workbook.xml.rels': options.relationships,
  };
  for (const [name, text] of Object.entries(options.sheets)) {
    files[name] = options.deflatedMembers?.has(name) ? { text, compressionMethod: 8 } : text;
  }
  if (options.sharedStrings !== undefined) files['xl/sharedStrings.xml'] = options.sharedStrings;
  if (options.styles !== undefined) files['xl/styles.xml'] = options.styles;
  return zipFiles(files);
};

const singleSheetArchive = (sheet: string, options: { activeTab?: string } = {}): Buffer => {
  const workbookView =
    options.activeTab === undefined ? '' : `<workbookView activeTab="${options.activeTab}"/>`;
  return workbookArchive({
    workbook: `<workbook>${workbookView}<sheets><sheet name="Sheet" r:id="r1"/></sheets></workbook>`,
    relationships: `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>`,
    sheets: { 'xl/worksheets/sheet1.xml': sheet },
  });
};

const stylesXml = (): string => {
  return `<styleSheet><numFmts>
    <numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm:ss"/>
    <numFmt numFmtId="165" formatCode="hh:mm:ss"/>
    <numFmt numFmtId="166" formatCode="mm"/>
    <numFmt numFmtId="167" formatCode="0;yyyy-mm-dd"/>
    <numFmt numFmtId="bad" formatCode="yyyy-mm-dd"/>
    <numFmt numFmtId="168" formatCode="&quot;literal&quot;0"/>
    <numFmt numFmtId="170" formatCode="[hh]:mm:ss"/>
    <numFmt numFmtId="171" formatCode="[hh]:mm:ss.000"/>
  </numFmts><cellXfs>
    <xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/>
    <xf numFmtId="166"/><xf numFmtId="167"/><xf numFmtId="168"/><xf/>
    <xf numFmtId="170"/><xf numFmtId="171"/><xf numFmtId="46"/>
  </cellXfs></styleSheet>`;
};

type ZipFile = string | { text: string; compressionMethod: number };

const zipFiles = (files: Record<string, ZipFile>): Buffer => {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, file] of Object.entries(files)) {
    const text = typeof file === 'string' ? file : file.text;
    const compressionMethod = typeof file === 'string' ? 0 : file.compressionMethod;
    const filename = Buffer.from(name);
    const content = Buffer.from(text);
    const compressed = compressionMethod === 8 ? deflateRawSync(content) : content;
    const extra = Buffer.from([0xca, 0xfe]);
    const comment = Buffer.from('x');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(compressionMethod, 8);
    local.writeUInt32LE(crc32(content), 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(content.length, 22);
    local.writeUInt16LE(filename.length, 26);
    local.writeUInt16LE(extra.length, 28);
    localParts.push(local, filename, extra, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(compressionMethod, 10);
    central.writeUInt32LE(crc32(content), 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(content.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt16LE(extra.length, 30);
    central.writeUInt16LE(comment.length, 32);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, filename, extra, comment);
    offset += local.length + filename.length + extra.length + compressed.length;
  }

  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
};

const crc32 = (buffer: Buffer): number => {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
};
