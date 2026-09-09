import type {
  CliCommand,
  CliSnapshotDataType,
  CliSnapshotExample,
  CliSnapshotInputKind,
} from '@csv-types/examples';

type ExpandedCase = Omit<CliSnapshotExample, 'command' | 'coverage'> & {
  readonly dataset: string;
  readonly inputKinds: readonly CliSnapshotInputKind[];
  readonly dataTypes: readonly CliSnapshotDataType[];
};

const allDataTypes: readonly CliSnapshotDataType[] = [
  'boolean',
  'date',
  'datetime',
  'decimal',
  'empty',
  'integer',
  'multiline',
  'null',
  'text',
  'unicode',
];
const defineExpandedSnapshots = (
  command: CliCommand,
  cases: readonly ExpandedCase[],
): CliSnapshotExample[] =>
  cases.map(({ dataset, inputKinds, dataTypes, ...example }) => ({
    command,
    ...example,
    coverage: { dataset, inputKinds, dataTypes },
  }));
const ENTITIES = 'tests/fixtures/snapshot_entities.csv';
const METRICS = 'tests/fixtures/snapshot_metrics.csv';
const LABELS = 'tests/fixtures/snapshot_labels.csv';
const EVENTS = 'tests/fixtures/snapshot_events.csv';
const fileCase = (
  title: string,
  args: readonly string[],
  dataset: string,
  dataTypes: readonly CliSnapshotDataType[] = allDataTypes,
): ExpandedCase => ({
  title,
  args,
  dataset,
  inputKinds: ['file'],
  dataTypes,
});
const csvjoinCases: readonly ExpandedCase[] = [
  fileCase(
    'expanded entities with metrics',
    ['-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics',
  ),
  fileCase(
    'expanded left entities with metrics',
    ['-c', 'id,entity_id', '--left', ENTITIES, METRICS],
    'entities-metrics-left',
  ),
  fileCase(
    'expanded right entities with metrics',
    ['-c', 'id,entity_id', '--right', ENTITIES, METRICS],
    'entities-metrics-right',
  ),
  fileCase(
    'expanded outer entities with metrics',
    ['-c', 'id,entity_id', '--outer', ENTITIES, METRICS],
    'entities-metrics-outer',
  ),
  fileCase(
    'expanded raw entities with metrics',
    ['--no-inference', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-raw',
  ),
  fileCase(
    'expanded unsniffed entities with metrics',
    ['--snifflimit', '0', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-unsniffed',
  ),
  fileCase(
    'expanded numbered entities with metrics',
    ['--linenumbers', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-numbered',
  ),
  fileCase(
    'expanded bom entities with metrics',
    ['--add-bom', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-bom',
  ),
  fileCase(
    'expanded blank entities with metrics',
    ['--blanks', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-blanks',
  ),
  fileCase(
    'expanded null entities with metrics',
    ['--null-value', 'NA', '-c', 'id,entity_id', ENTITIES, METRICS],
    'entities-metrics-null',
  ),
  fileCase(
    'expanded entities with events',
    ['-c', 'id,entity_id', ENTITIES, EVENTS],
    'entities-events',
  ),
  fileCase(
    'expanded left entities with events',
    ['-c', 'id,entity_id', '--left', ENTITIES, EVENTS],
    'entities-events-left',
  ),
  fileCase(
    'expanded right entities with events',
    ['-c', 'id,entity_id', '--right', ENTITIES, EVENTS],
    'entities-events-right',
  ),
  fileCase(
    'expanded outer entities with events',
    ['-c', 'id,entity_id', '--outer', ENTITIES, EVENTS],
    'entities-events-outer',
  ),
  fileCase('expanded metrics with events', ['-c', 'entity_id', METRICS, EVENTS], 'metrics-events'),
  fileCase(
    'expanded left metrics with events',
    ['-c', 'entity_id', '--left', METRICS, EVENTS],
    'metrics-events-left',
  ),
  fileCase(
    'expanded right metrics with events',
    ['-c', 'entity_id', '--right', METRICS, EVENTS],
    'metrics-events-right',
  ),
  fileCase(
    'expanded outer metrics with events',
    ['-c', 'entity_id', '--outer', METRICS, EVENTS],
    'metrics-events-outer',
  ),
  fileCase('expanded entities with labels', ['-c', 'id,code', ENTITIES, LABELS], 'entities-labels'),
  fileCase(
    'expanded outer entities with labels',
    ['-c', 'id,code', '--outer', ENTITIES, LABELS],
    'entities-labels-outer',
  ),
  fileCase(
    'expanded three way entity join',
    ['-c', 'id,entity_id,entity_id', ENTITIES, METRICS, EVENTS],
    'entities-metrics-events',
  ),
  fileCase('expanded sequential entity tables', [ENTITIES, LABELS], 'entities-labels-sequential'),
];
const csvstackCases: readonly ExpandedCase[] = [
  fileCase('expanded stack entities', [ENTITIES], 'entities'),
  fileCase('expanded stack metrics', [METRICS], 'metrics'),
  fileCase('expanded stack labels', [LABELS], 'labels'),
  fileCase('expanded stack events', [EVENTS], 'events'),
  fileCase('expanded stack entities then metrics', [ENTITIES, METRICS], 'entities-metrics'),
  fileCase('expanded stack metrics then entities', [METRICS, ENTITIES], 'metrics-entities'),
  fileCase('expanded stack entities then labels', [ENTITIES, LABELS], 'entities-labels'),
  fileCase('expanded stack labels then entities', [LABELS, ENTITIES], 'labels-entities'),
  fileCase('expanded stack entities then events', [ENTITIES, EVENTS], 'entities-events'),
  fileCase('expanded stack events then entities', [EVENTS, ENTITIES], 'events-entities'),
  fileCase('expanded stack metrics then events', [METRICS, EVENTS], 'metrics-events'),
  fileCase('expanded stack events then metrics', [EVENTS, METRICS], 'events-metrics'),
  fileCase('expanded stack three datasets', [ENTITIES, METRICS, EVENTS], 'entities-metrics-events'),
  fileCase(
    'expanded stack reordered datasets',
    [ENTITIES, EVENTS, METRICS],
    'entities-events-metrics',
  ),
  fileCase('expanded stack four datasets', [ENTITIES, METRICS, LABELS, EVENTS], 'all-specialized'),
  fileCase('expanded stack repeated entities', [ENTITIES, ENTITIES], 'entities-repeated'),
  fileCase(
    'expanded grouped entity data',
    ['--groups', 'entities,metrics', ENTITIES, METRICS],
    'entities-metrics-groups',
  ),
  fileCase(
    'expanded grouped three datasets',
    ['--groups', 'entities,metrics,events', ENTITIES, METRICS, EVENTS],
    'three-groups',
  ),
  fileCase(
    'expanded filename entity data',
    ['--filenames', ENTITIES, EVENTS],
    'entity-event-files',
  ),
  fileCase(
    'expanded named filename column',
    ['--filenames', '--group-name', 'source_file', ENTITIES, LABELS],
    'named-files',
  ),
  fileCase('expanded numbered stack', ['--linenumbers', ENTITIES, METRICS], 'numbered-stack'),
  fileCase('expanded bom stack', ['--add-bom', ENTITIES, LABELS], 'bom-stack'),
];
const interactiveCase = (
  title: string,
  args: readonly string[],
  expression: string,
): ExpandedCase => ({
  title,
  args,
  stdin: `${expression}\n`,
  dataset: `interactive-${title}`,
  inputKinds: ['file', 'interactive'],
  dataTypes: allDataTypes,
});
const csvjsCases: readonly ExpandedCase[] = [
  interactiveCase('expanded first entity dictionary', ['--dict', ENTITIES], 'reader.next().value'),
  interactiveCase('expanded all entity dictionaries', ['--dict', ENTITIES], '[...reader]'),
  interactiveCase(
    'expanded entity dictionary keys',
    ['--dict', ENTITIES],
    'Object.keys(reader.next().value)',
  ),
  interactiveCase(
    'expanded entity dictionary values',
    ['--dict', ENTITIES],
    'Object.values(reader.next().value)',
  ),
  interactiveCase(
    'expanded entity names',
    ['--dict', ENTITIES],
    '[...reader].map((row) => row.name)',
  ),
  interactiveCase(
    'expanded entity booleans',
    ['--dict', ENTITIES],
    '[...reader].map((row) => row.active)',
  ),
  interactiveCase(
    'expanded entity balances',
    ['--dict', ENTITIES],
    '[...reader].map((row) => row.balance)',
  ),
  interactiveCase(
    'expanded entity notes',
    ['--dict', ENTITIES],
    '[...reader].map((row) => row.note)',
  ),
  interactiveCase(
    'expanded entity identifiers',
    ['--dict', ENTITIES],
    '[...reader].map((row) => row.id)',
  ),
  interactiveCase('expanded entity dictionary count', ['--dict', ENTITIES], '[...reader].length'),
  interactiveCase('expanded raw entity rows', [ENTITIES], '[...reader]'),
  interactiveCase('expanded first raw entity row', [ENTITIES], 'reader.next().value'),
  interactiveCase('expanded raw entity line number', [ENTITIES], 'reader.lineNumber'),
  interactiveCase('expanded raw entity advance', [ENTITIES], 'reader.next()'),
  interactiveCase('expanded headerless entity rows', ['--no-header-row', ENTITIES], '[...reader]'),
  interactiveCase('expanded typed entity columns', ['--typed', ENTITIES], 'table.columnNames'),
  interactiveCase('expanded typed entity types', ['--typed', ENTITIES], 'table.columnTypes'),
  interactiveCase('expanded typed entity rows', ['--typed', ENTITIES], 'table.rows'),
  interactiveCase('expanded first typed entity', ['--typed', ENTITIES], 'table.rows[0]'),
  interactiveCase('expanded typed entity balance', ['--typed', ENTITIES], 'table.rows[0][5]'),
  interactiveCase(
    'expanded untyped entity types',
    ['--typed', '--no-inference', ENTITIES],
    'table.columnTypes',
  ),
  interactiveCase(
    'expanded serialized entity table',
    ['--typed', ENTITIES],
    'JSON.stringify(table.rows)',
  ),
];
const conversionCase = (
  title: string,
  args: readonly string[],
  dataset: string,
  dataTypes: readonly CliSnapshotDataType[],
  stdin?: string,
): ExpandedCase => ({
  title,
  args,
  stdin,
  dataset,
  inputKinds: stdin === undefined ? ['file'] : ['stdin'],
  dataTypes,
});
const in2csvCases: readonly ExpandedCase[] = [
  conversionCase(
    'expanded json text and integers',
    ['--format', 'json'],
    'json-text-integers',
    ['text', 'integer'],
    '[{"name":"Ada","count":7},{"name":"Grace","count":9}]',
  ),
  conversionCase(
    'expanded json booleans and nulls',
    ['--format', 'json'],
    'json-booleans-nulls',
    ['text', 'boolean', 'null', 'empty'],
    '[{"name":"Ada","active":true,"note":null},{"name":"Grace","active":false,"note":""}]',
  ),
  conversionCase(
    'expanded json decimals',
    ['--format', 'json'],
    'json-decimals',
    ['text', 'decimal'],
    '[{"item":"book","amount":12.5},{"item":"pen","amount":0.75}]',
  ),
  conversionCase(
    'expanded json unicode',
    ['--format', 'json', '--no-inference'],
    'json-unicode',
    ['text', 'unicode'],
    '[{"city":"Łódź"},{"city":"東京"}]',
  ),
  conversionCase(
    'expanded json multiline',
    ['--format', 'json', '--no-inference'],
    'json-multiline',
    ['text', 'multiline'],
    '[{"id":1,"note":"line one\\nline two"}]',
  ),
  conversionCase(
    'expanded json dates',
    ['--format', 'json'],
    'json-dates',
    ['text', 'date', 'datetime'],
    '[{"on":"2026-07-22","at":"2026-07-22T08:15:30Z"}]',
  ),
  conversionCase(
    'expanded sparse json',
    ['--format', 'json', '--no-inference'],
    'json-sparse',
    ['text', 'integer', 'empty'],
    '[{"name":"Ada","a":1},{"name":"Grace","b":2},{"name":"Linus","a":3,"b":4}]',
  ),
  conversionCase(
    'expanded json array rows',
    ['--format', 'json', '--no-inference'],
    'json-arrays',
    ['text', 'integer'],
    '[["name","score"],["Ada",10],["Grace",12]]',
  ),
  conversionCase(
    'expanded keyed json rows',
    ['--format', 'json', '--key', 'rows', '--no-inference'],
    'json-keyed',
    ['text', 'integer'],
    '{"rows":[{"name":"Ada","score":10},{"name":"Grace","score":12}]}',
  ),
  conversionCase(
    'expanded ndjson records',
    ['--format', 'ndjson', '--no-inference'],
    'ndjson-records',
    ['text', 'integer'],
    '{"name":"Ada","score":10}\n{"name":"Grace","score":12}\n',
  ),
  conversionCase(
    'expanded ndjson null records',
    ['--format', 'ndjson'],
    'ndjson-nulls',
    ['text', 'boolean', 'null', 'empty'],
    '{"name":"Ada","active":true,"note":null}\n{"name":"Grace","active":false,"note":""}\n',
  ),
  conversionCase(
    'expanded nested ndjson',
    ['--format', 'ndjson', '--no-inference'],
    'ndjson-nested',
    ['text', 'integer'],
    '{"name":"Ada","meta":{"score":10}}\n{"name":"Grace","meta":{"score":12}}\n',
  ),
  conversionCase(
    'expanded mixed csv',
    ['--format', 'csv', '--snifflimit', '0'],
    'csv-mixed',
    allDataTypes,
    'name,count,ratio,active,on,at,note\nŁukasz,7,3.14,true,2026-07-22,2026-07-22T08:15:30Z,"line one\nline two"\n東京,,0.5,false,1970-01-01,1970-01-01T00:00:00Z,\n',
  ),
  conversionCase(
    'expanded raw csv',
    ['--format', 'csv', '--no-inference', '--snifflimit', '0'],
    'csv-raw',
    ['text', 'integer', 'empty'],
    'name,value,note\nAda,10,\nGrace,12,ready\n',
  ),
  conversionCase(
    'expanded entity csv file',
    ['--format', 'csv', '--snifflimit', '0', ENTITIES],
    'entity-csv',
    allDataTypes,
  ),
  conversionCase(
    'expanded inline geojson',
    ['--format', 'geojson'],
    'geojson-inline',
    ['text', 'integer', 'decimal', 'unicode'],
    '{"type":"FeatureCollection","features":[{"type":"Feature","properties":{"name":"Łódź","count":2},"geometry":{"type":"Point","coordinates":[19.46,51.76]}}]}',
  ),
  conversionCase(
    'expanded geojson file',
    ['--format', 'geojson', '--add-bom', 'tests/fixtures/points.geojson'],
    'geojson-file',
    ['text', 'decimal'],
  ),
  conversionCase(
    'expanded fixed width file',
    [
      '--format',
      'fixed',
      '--schema',
      'tests/fixtures/fixed_schema.csv',
      '--add-bom',
      'tests/fixtures/fixed_width.txt',
    ],
    'fixed-width',
    ['text', 'integer'],
  ),
  conversionCase(
    'expanded dbf file',
    ['--format', 'dbf', '--add-bom', 'tests/fixtures/simple.dbf'],
    'dbf',
    ['text', 'integer'],
  ),
  conversionCase(
    'expanded typed xlsx file',
    ['--format', 'xlsx', '--no-inference', 'tests/fixtures/types.xlsx'],
    'xlsx-types',
    allDataTypes,
  ),
  conversionCase(
    'expanded xlsx sheet names',
    ['--format', 'xlsx', '--names', 'tests/fixtures/types.xlsx'],
    'xlsx-names',
    ['text'],
  ),
  conversionCase(
    'expanded bom xlsx file',
    ['--format', 'xlsx', '--add-bom', 'tests/fixtures/simple.xlsx'],
    'xlsx-bom',
    ['text', 'integer'],
  ),
];
const queryCase = (
  title: string,
  sql: string,
  dataTypes: readonly CliSnapshotDataType[],
  extraArgs: readonly string[] = [],
): ExpandedCase => ({
  title,
  args: [...extraArgs, '--query', sql],
  dataset: `query-${title}`,
  inputKinds: ['query'],
  dataTypes,
});
const sql2csvCases: readonly ExpandedCase[] = [
  queryCase('expanded query plain text', "select 'alpha' as value union all select 'beta'", [
    'text',
  ]),
  queryCase(
    'expanded query integers',
    'select -2 as value union all select 0 union all select 42',
    ['integer'],
  ),
  queryCase(
    'expanded query decimals',
    'select -3.25 as value union all select 0.5 union all select 12.50',
    ['decimal'],
  ),
  queryCase('expanded query booleans', 'select true as enabled union all select false', [
    'boolean',
  ]),
  queryCase(
    'expanded query dates',
    "select date('2024-02-29') as value union all select date('2026-07-22')",
    ['date'],
  ),
  queryCase(
    'expanded query datetimes',
    "select datetime('1970-01-01T00:00:00Z') as value union all select datetime('2026-07-22T08:15:30Z')",
    ['datetime'],
  ),
  queryCase('expanded query null and empty', "select null as missing, '' as empty_value", [
    'null',
    'empty',
  ]),
  queryCase(
    'expanded query unicode',
    "select 'Łódź' as city union all select '東京' union all select 'القاهرة'",
    ['text', 'unicode'],
  ),
  queryCase('expanded query multiline', "select 'line one' || char(10) || 'line two' as note", [
    'text',
    'multiline',
  ]),
  queryCase(
    'expanded query quoted delimiters',
    "select 'left,right' as comma, 'quoted \"value\"' as quote",
    ['text'],
  ),
  queryCase(
    'expanded query mixed values',
    "select 'Ada' as name, 7 as count, 3.14 as ratio, true as active, null as note",
    ['text', 'integer', 'decimal', 'boolean', 'null'],
  ),
  queryCase(
    'expanded query recursive integers',
    'with recursive n(value) as (select 1 union all select value + 1 from n where value < 8) select value from n',
    ['integer'],
  ),
  queryCase(
    'expanded query calculated decimals',
    'select round(10.0 / 3, 4) as ratio, abs(-12.5) as magnitude',
    ['decimal'],
  ),
  queryCase(
    'expanded query duplicate rows',
    "select 'same' as value union all select 'same' union all select 'different'",
    ['text'],
  ),
  queryCase(
    'expanded query distinct rows',
    'select distinct value from (select 1 as value union all select 1 union all select 2) order by value',
    ['integer'],
  ),
  queryCase(
    'expanded query sorted unicode',
    "select '東京' as value union all select 'Łódź' union all select 'Ada' order by value",
    ['text', 'unicode'],
  ),
  queryCase('expanded query empty result', 'select 1 as value where false', ['integer', 'empty']),
  queryCase(
    'expanded query headerless mixed',
    "select 'Ada' as name, 10 as score union all select 'Grace', 12",
    ['text', 'integer'],
    ['--no-header-row'],
  ),
  queryCase(
    'expanded query numbered mixed',
    "select 'Ada' as name, 10 as score union all select 'Grace', 12",
    ['text', 'integer'],
    ['--linenumbers'],
  ),
  queryCase(
    'expanded query numbered headerless',
    "select 'Ada' as name, 10 as score union all select 'Grace', 12",
    ['text', 'integer'],
    ['--no-header-row', '--linenumbers'],
  ),
  queryCase(
    'expanded query date arithmetic',
    "select date('2026-07-22', '+10 days') as later, julianday('2026-07-22') - julianday('2026-07-01') as days",
    ['date', 'integer'],
  ),
  queryCase(
    'expanded query every type',
    "select 'Łódź' as text_value, 7 as integer_value, 3.14 as decimal_value, true as boolean_value, date('2026-07-22') as date_value, datetime('2026-07-22T08:15:30Z') as datetime_value, null as null_value, '' as empty_value, 'line one' || char(10) || 'line two' as multiline_value",
    allDataTypes,
  ),
];

/** Expanded file, interactive, conversion, and SQL-query snapshot matrix. */
export const expandedSpecializedSnapshotExamples: readonly CliSnapshotExample[] = [
  ...defineExpandedSnapshots('simple-csv-join', csvjoinCases),
  ...defineExpandedSnapshots('simple-csv-js', csvjsCases),
  ...defineExpandedSnapshots('simple-csv-stack', csvstackCases),
  ...defineExpandedSnapshots('simple-csv-in2csv', in2csvCases),
  ...defineExpandedSnapshots('simple-csv-sql2csv', sql2csvCases),
];
