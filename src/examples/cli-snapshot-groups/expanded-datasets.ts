import type { CliSnapshotDataType } from '@csv-types/examples';

type ExpandedCsvDataset = {
  readonly id: string;
  readonly csv: string;
  readonly dataTypes: readonly CliSnapshotDataType[];
};

const csv = (...rows: string[]): string => `${rows.join('\n')}\n`;

/** Diverse, deterministic CSV inputs shared by expanded command snapshots. */
export const expandedCsvDatasets: readonly ExpandedCsvDataset[] = [
  {
    id: 'plain-text',
    csv: csv('name,category', 'Ada,engineer', 'Grace,scientist'),
    dataTypes: ['text'],
  },
  {
    id: 'positive-integers',
    csv: csv('name,count', 'alpha,1', 'beta,42', 'gamma,9000'),
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'signed-integers',
    csv: csv('name,delta', 'loss,-12', 'flat,0', 'gain,+8'),
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'fixed-decimals',
    csv: csv('item,amount', 'book,12.50', 'pen,0.75', 'refund,-3.25'),
    dataTypes: ['text', 'decimal'],
  },
  {
    id: 'scientific-decimals',
    csv: csv('sample,value', 'tiny,1.2e-7', 'large,6.022e23', 'negative,-4.5E+3'),
    dataTypes: ['text', 'decimal'],
  },
  {
    id: 'boolean-values',
    csv: csv('feature,enabled', 'alpha,true', 'beta,false', 'gamma,TRUE'),
    dataTypes: ['text', 'boolean'],
  },
  {
    id: 'iso-dates',
    csv: csv('event,on', 'launch,2026-07-22', 'epoch,1970-01-01', 'leap,2024-02-29'),
    dataTypes: ['text', 'date'],
  },
  {
    id: 'iso-datetimes',
    csv: csv('event,at', 'start,2026-07-22T08:15:30Z', 'offset,2024-01-01T12:30:00+02:00'),
    dataTypes: ['text', 'datetime'],
  },
  {
    id: 'null-and-empty',
    csv: csv('name,note,value', 'Ada,,10', 'Grace,NA,', 'Linus,null,0'),
    dataTypes: ['text', 'integer', 'null', 'empty'],
  },
  {
    id: 'empty-columns',
    csv: csv('name,left,right', 'Ada,,', 'Grace,,', 'Linus,value,'),
    dataTypes: ['text', 'empty'],
  },
  {
    id: 'unicode-scripts',
    csv: csv('city,country', 'Łódź,Polska', '東京,日本', 'القاهرة,مصر', 'Zürich,Schweiz'),
    dataTypes: ['text', 'unicode'],
  },
  {
    id: 'multiline-fields',
    csv: csv('id,note', '1,"first line\nsecond line"', '2,"single line"'),
    dataTypes: ['integer', 'text', 'multiline'],
  },
  {
    id: 'quoted-commas',
    csv: csv('name,address', 'Ada,"London, England"', 'Grace,"New York, USA"'),
    dataTypes: ['text'],
  },
  {
    id: 'leading-zero-codes',
    csv: csv('code,name', '001,Ada', '010,Grace', '100,Linus'),
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'large-integers',
    csv: csv('name,value', 'max-safe,9007199254740991', 'beyond-safe,9007199254740993'),
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'surrounding-whitespace',
    csv: csv('name,note', ' Ada , padded ', 'Grace,"  preserved  "'),
    dataTypes: ['text'],
  },
  {
    id: 'duplicate-values',
    csv: csv('group,value', 'alpha,1', 'alpha,1', 'beta,2', 'beta,2'),
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'mixed-records',
    csv: csv(
      'name,count,ratio,enabled,on,at,note',
      'Ada,10,0.25,true,2026-07-22,2026-07-22T08:15:30Z,ready',
      '東京,-2,3.5,false,2024-02-29,2024-02-29T23:59:59Z,',
    ),
    dataTypes: ['text', 'unicode', 'integer', 'decimal', 'boolean', 'date', 'datetime', 'empty'],
  },
  {
    id: 'windows-line-endings',
    csv: 'name,value\r\nalpha,1\r\nbeta,2\r\n',
    dataTypes: ['text', 'integer'],
  },
  {
    id: 'emoji-values',
    csv: csv('name,symbol', 'success,✅', 'warning,⚠️', 'rocket,🚀'),
    dataTypes: ['text', 'unicode'],
  },
  {
    id: 'escaped-quotes',
    csv: csv('speaker,quote', 'Ada,"That ""engine"" works"', 'Grace,"Ship it"'),
    dataTypes: ['text'],
  },
  {
    id: 'combined-edge-values',
    csv: csv(
      'text,integer,decimal,boolean,date,datetime,nullish,unicode,multiline',
      'alpha,7,3.14,true,2026-07-22,2026-07-22T10:00:00Z,,Łódź,"line one\nline two"',
      'beta,-1,-0.01,false,1970-01-01,1970-01-01T00:00:00Z,NA,東京,done',
    ),
    dataTypes: [
      'text',
      'integer',
      'decimal',
      'boolean',
      'date',
      'datetime',
      'null',
      'empty',
      'unicode',
      'multiline',
    ],
  },
];
