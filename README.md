# Simple CSV Tools

[![npm version](https://img.shields.io/npm/v/simple-csv-tools)](https://www.npmjs.com/package/simple-csv-tools)
[![license](https://img.shields.io/npm/l/simple-csv-tools)](./LICENSE)

Select, filter, sort, join, convert, validate, and query CSV with TypeScript or 16 CLI commands. The commands follow [csvkit](https://csvkit.readthedocs.io/) 2.2 and run on Node.js, with no Python needed. [AI agents](#for-ai-agents) get a ready skill.

[Documentation](https://simple-csv-tools.gtktsc.com/documentation) · [Usage guide](https://simple-csv-tools.gtktsc.com/usage) · [Examples](https://simple-csv-tools.gtktsc.com/examples) · [npm package](https://www.npmjs.com/package/simple-csv-tools)

## Choose an API

| API                                                       | Use it for                                                        |
| --------------------------------------------------------- | ----------------------------------------------------------------- |
| [`parseCsv` / `stringifyCsv`](#parse-and-stringify)       | Complete CSV text, positional columns, and repeated headers.      |
| [`parseCsvObjects` / `stringifyCsvObjects`](#object-rows) | Records with named fields and explicit output order.              |
| [`parseCsvStream` / `stringifyCsvStream`](#streaming)     | Large inputs and pipelines that process one record at a time.     |
| [Table transforms](#transforms)                           | Selecting, sorting, joining, deduplicating, and comparing tables. |
| [`simple-csv-tools/convert`](#conversion-subpath)         | Fixed-width records, spreadsheets, DBF, and GeoJSON.              |
| [`simple-csv-tools/sql`](#sql-subpath)                    | Local SQLite queries and optional external database adapters.     |
| [CLI commands](#cli-quick-start)                          | Shell pipelines, format conversion, schemas, and SQL reports.     |

Start with the quick starts, then copy a recipe for your input.
Option tables below include types, defaults, and example values.

## Reference index

- [Install](#install)
- [Library quick start](#library-quick-start) and [entrypoints](#library-entrypoints)
- [CLI quick start](#cli-quick-start) and [everyday workflows](#everyday-workflows)
- [CLI cookbook](#cli-cookbook): [exact matches](#match-substrings-or-whole-cells), [TSV and NDJSON](#export-tsv-and-ndjson-without-changing-ids), [left joins](#keep-unmatched-left-rows), [invalid records](#collect-invalid-rows-and-inspect-exit-3)
- [Commands](#commands)
- [For AI agents](#for-ai-agents)
- [Differences from csvkit](#differences-from-csvkit)
- [Data preservation](#preserve-data-intentionally) and [large files](#large-files)
- [TypeScript API](#typescript-api): [rows](#parse-and-stringify), [objects](#object-rows), [streams](#streaming), [transforms](#transforms), [errors](#errors)
- [Library recipes](#typescript-api): [dialects and BOM](#convert-delimiters-line-endings-and-bom), [explicit headers](#name-headerless-columns-and-fill-missing-cells), [streaming filters](#filter-a-stream-without-buffering-the-file), [fixed-width streams](#stream-fixed-width-records-to-csv), [SQL integers in JSON](#serialize-large-sql-integers-as-json)
- [Conversion API](#conversion-subpath) and [SQL API](#sql-subpath)
- [Public types](#public-type-reference)
- [Shared CLI options](#shared-cli-options) and [command reference](#complete-command-reference)
- [Schemas](#explicit-input-schema-and-invalid-records), [exact decimals](#exact-decimal), [manifests](#input-manifests), and [SQL scripts](#one-load-sql-scripts-and-multiple-results)
- [Behavior and limits](#behavior-and-limits)
- [Dependencies and native codecs](#dependencies)
- [Development](#development) and [release](#release)
- [Changes in 1.1.0](#changes-in-110)
- [License and third-party notices](#license)

## Install

Requires **Node.js 22.18.0 or newer**. The library uses **ESM**.

```sh
npm install simple-csv-tools
```

For terminal commands:

```sh
npm install --global simple-csv-tools
```

Run local commands through npm scripts or `npx`.
CSV and local SQLite need no SQL drivers; see [dependencies and native codecs](#dependencies).

## Library quick start

```ts
import { parseCsv, selectColumns, stringifyCsv } from 'simple-csv-tools';

const [headers = [], ...rows] = parseCsv('name,score\nAda,10\nGrace,12\n');
const selected = selectColumns({ headers, rows }, ['name']);

process.stdout.write(stringifyCsv([selected.headers, ...selected.rows]));
// name
// Ada
// Grace
```

Parsing returns string cells, including headers; transforms return new arrays.
Use `parseCsvObjects` for named fields and row arrays for repeated headers.

Read named fields while preserving text:

```ts
import { parseCsvObjects } from 'simple-csv-tools';

const records = parseCsvObjects('id,name\n001,Ada\n');
console.log(records[0]?.id);
// 001
```

Query local SQLite without a database driver:

```ts
import { querySqlite } from 'simple-csv-tools/sql';

const result = await querySqlite(':memory:', "SELECT 'Ada' AS name");
console.log(result?.rows[0]?.[0]);
// Ada
```

### Library entrypoints

| Entry point                     | Purpose                                                                 |
| ------------------------------- | ----------------------------------------------------------------------- |
| `simple-csv-tools`              | Parse, write, stream, transform, infer, and summarize CSV.              |
| `simple-csv-tools/convert`      | JSON geometry, fixed-width, DBF, XLS, XLSX, ODS, and Zstandard helpers. |
| `simple-csv-tools/sql`          | Local SQLite and optional external database adapters.                   |
| `simple-csv-tools/package.json` | Package metadata.                                                       |

[Full API reference, options, types, and errors](#typescript-api).

## CLI quick start

Create a file, then filter, select, and preview its rows:

```sh
printf 'id,name,score,team\n001,Ada,10,core\n002,Grace,12,tools\n' > people.csv

simple-csv-grep -c team -m core people.csv | simple-csv-cut -c id,name
simple-csv-sort -c score -r people.csv | simple-csv-look
simple-csv-json --no-inference people.csv
```

The first pipeline prints:

```csv
id,name
001,Ada
```

Pass a file or use stdin; `-` selects stdin explicitly.
`simple-csv-js` reserves stdin for its REPL; `simple-csv-sql2csv` reads a database.

Every command supports `--help` and `--version`.
Commands write data to stdout and diagnostics to stderr.

Failures return a nonzero exit code.
Closed downstream pipes exit without a stack trace.

## Everyday workflows

Convert Excel, LibreOffice, TSV, or JSON to CSV:

```sh
simple-csv-in2csv workbook.xlsx --sheet Customers | simple-csv-cut -c name,email
simple-csv-format --tabs input.tsv > output.csv
simple-csv-in2csv --format json records.json > records.csv
```

Validate row widths or write a result atomically:

```sh
simple-csv-clean --length-mismatch people.csv > checked.csv
simple-csv-cut -c id,name people.csv --output names.csv
```

Never redirect `>` to the input file: the shell truncates it before reading.
Use `--output` to write a temporary file and publish it only after success.

Remove repeated rows, or list what changed between two versions of a file:

```sh
simple-csv-dedupe -c id --keep last people.csv > unique.csv
simple-csv-diff -c id people.csv unique.csv
```

Join, stack, and query:

```sh
printf 'id,status\n001,active\n002,inactive\n' > labels.csv
simple-csv-join --no-inference -c id people.csv labels.csv
simple-csv-stack people.csv people.csv > combined.csv
simple-csv-sql --no-inference --tables people \
  --query "SELECT name FROM people WHERE score = '12'" people.csv
simple-csv-sql2csv --db sqlite:///:memory: --query "SELECT 'Ada' AS name"
```

## CLI cookbook

These recipes use the `people.csv` from the CLI quick start:

```csv
id,name,score,team
001,Ada,10,core
002,Grace,12,tools
```

### Match substrings or whole cells

`--match` finds a substring; both team names contain `o`. Anchor a regex to match a whole cell.

```sh
simple-csv-grep -c team -m o people.csv
```

```csv
id,name,score,team
001,Ada,10,core
002,Grace,12,tools
```

```sh
simple-csv-grep -c team -r '^core$' people.csv
```

```csv
id,name,score,team
001,Ada,10,core
```

### Export TSV and NDJSON without changing IDs

Formatting preserves text cells; `--no-inference` keeps NDJSON values as strings. The TSV output below contains literal tabs.

```sh
simple-csv-format --out-tabs people.csv
```

```tsv
id	name	score	team
001	Ada	10	core
002	Grace	12	tools
```

```sh
simple-csv-json --stream --no-inference people.csv
```

```jsonl
{"id": "001", "name": "Ada", "score": "10", "team": "core"}
{"id": "002", "name": "Grace", "score": "12", "team": "tools"}
```

### Keep unmatched left rows

Save this as `active-labels.csv`. A left join keeps Grace's row even though her ID has no match.

```csv
id,status
001,active
```

```sh
simple-csv-join --no-inference -c id --left people.csv active-labels.csv
```

```csv
id,name,score,team,status
001,Ada,10,core,active
002,Grace,12,tools,
```

### Collect invalid rows and inspect exit 3

Save this input as `people-invalid.csv`:

```csv
id,name,score,team
001,Ada,10,core
002,Grace,12,tools
003,Lin,invalid,tools
```

Save this schema as `people.schema.json`:

```json
{
  "id": {
    "type": "text",
    "required": true
  },
  "score": {
    "type": "integer",
    "required": true
  }
}
```

```sh
simple-csv-stack people-invalid.csv --schema people.schema.json \
  --on-invalid collect --rejects people-rejected.jsonl --output people-valid.csv
```

The command exits `3`, leaves stdout empty, and writes this summary to stderr:

```text
records: read=3 accepted=2 rejected=1
```

`people-valid.csv` contains the valid rows:

```csv
id,name,score,team
001,Ada,10,core
002,Grace,12,tools
```

`people-rejected.jsonl` identifies the invalid value and its source line:

<!-- prettier-ignore -->
```jsonl
{"source":"people-invalid.csv","line":4,"values":{"id":"003","name":"Lin","score":"invalid","team":"tools"},"metadata":{},"issues":[{"column":"score","value":"invalid","code":"invalid_integer","message":"invalid signed 64-bit integer"}]}
```

## Commands

| Command                                     | Purpose                                             |
| ------------------------------------------- | --------------------------------------------------- |
| [`simple-csv-cut`](#simple-csv-cut)         | Select and reorder columns.                         |
| [`simple-csv-grep`](#simple-csv-grep)       | Filter by value, regex, or match file.              |
| [`simple-csv-sort`](#simple-csv-sort)       | Sort by one or more columns.                        |
| [`simple-csv-join`](#simple-csv-join)       | Join files by key.                                  |
| [`simple-csv-stack`](#simple-csv-stack)     | Stack rows from multiple files.                     |
| [`simple-csv-dedupe`](#simple-csv-dedupe)   | Remove repeated rows.                               |
| [`simple-csv-diff`](#simple-csv-diff)       | List the differences between two files.             |
| [`simple-csv-clean`](#simple-csv-clean)     | Validate and repair inconsistent rows.              |
| [`simple-csv-format`](#simple-csv-format)   | Change delimiters, quoting, and line endings.       |
| [`simple-csv-json`](#simple-csv-json)       | Export JSON, NDJSON, or GeoJSON.                    |
| [`simple-csv-look`](#simple-csv-look)       | Preview a table.                                    |
| [`simple-csv-stat`](#simple-csv-stat)       | Summarize columns.                                  |
| [`simple-csv-in2csv`](#simple-csv-in2csv)   | Convert JSON, Excel, ODS, DBF, or fixed-width data. |
| [`simple-csv-sql`](#simple-csv-sql)         | Generate SQL, query CSV, or load a database.        |
| [`simple-csv-sql2csv`](#simple-csv-sql2csv) | Export a SQL query to CSV.                          |
| [`simple-csv-js`](#simple-csv-js)           | Explore a file in a JavaScript REPL.                |

## For AI agents

`skills/simple-csv-tools` holds a skill in the open [Agent Skills](https://agentskills.io/specification) format. It tells an agent which command fits which task, how to look at an unknown file, and how to keep values such as `007` and `NA` unchanged. Install it for the agents you use:

```sh
npx skills add gtktsc/simple-csv-tools
```

The same files are in the npm package. In Claude Code the repository also works as a plugin: `/plugin marketplace add gtktsc/simple-csv-tools`, then `/plugin install simple-csv-tools@simple-csv-tools`.

For a tool without skills, add one line to its instructions file:

```text
To read, check, convert or query CSV files, read node_modules/simple-csv-tools/skills/simple-csv-tools/SKILL.md first.
```

Tests run every example of the skill and compare the output, so its commands cannot drift from the CLI.

## Preserve data intentionally

- Library parsers preserve text, including leading zeros. Typed commands convert it: `007` becomes `7`, `NA` and `none` become empty, and a column with only `0` and `1` becomes boolean.
- Use `--text-columns id,code` to keep chosen columns as text and still type the others. Use `--no-inference --blanks` to keep every cell.
- Use `-d` for a known delimiter and `-y 0` to disable detection where supported.
- Typed CLI JSON uses IEEE-754 numbers and can round large integers or long decimals. `simple-csv-json --integers` writes whole numbers with every digit; `-I` keeps all numbers as strings.
- Numeric statistics and `summarizeCsv` have limited precision. Use an [explicit schema and `DECIMAL_SUM`](#exact-decimal) for exact decimal values and totals.
- Other JSON parsers may round numeric tokens even when the output preserves every digit.
- Parsing accepts some malformed quotes. Use `strict: true` in the library or `simple-csv-clean --length-mismatch` to check the structure, and schemas to validate values and handle invalid records.
- CSV supports escaped quotes, multiline cells, Unicode/BOM, and CRLF/LF. Use row arrays to preserve duplicate headers.
- Run only trusted JavaScript in `simple-csv-js`; it has your process permissions.

See [behavior and limits](#behavior-and-limits) for parsing, precision, and integration boundaries.

## Large files

Use async iterables and a sink that respects backpressure:

```ts
import { createReadStream, createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { parseCsvStream, stringifyCsvStream } from 'simple-csv-tools';

const rows = parseCsvStream(createReadStream('input.csv'));
await pipeline(stringifyCsvStream(rows), createWriteStream('output.csv'));
```

[Streaming paths](#shared-cli-options) process records incrementally.
Memory use still grows with the size of each record.

Sorting, joins, statistics, previews, XLS/XLSX, and whole JSON documents buffer data.
XZ/Zstandard decompression and delimiter sniffing with `-y -1` also buffer the input.

Schema-backed local SQL streams through a temporary SQLite database; query plans may need more memory or disk space.
Atomic output does not make a buffered operation stream.

## TypeScript API

Install `typescript` and `@types/node` as development dependencies for Node TypeScript projects.
Set `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, and `"types": ["node"]` in `compilerOptions`.

TypeScript 6 requires explicit Node types. Packed consumer checks compile every entrypoint strictly,
without `skipLibCheck`.

### Parse and stringify

```ts
import { parseCsv, stringifyCsv } from 'simple-csv-tools';

const rows = parseCsv('name;score\nAda;10\n', { delimiter: ';' });
const output = stringifyCsv(rows, { delimiter: ';', quoteMode: 'minimal' });
process.stdout.write(output);
// name;score
// Ada;10
```

The delimiter is a comma unless you set another one. Use `delimiter: 'auto'` to detect `,`, `;`, tab, or `|`.

Use `strict: true` for files from other people. It throws `CsvParseError` with the line number for an open quote, text after a closing quote, and a row of a different width.

#### Convert delimiters, line endings, and BOM

Normalize multiline input before writing quoted TSV with CRLF records and a BOM.
`recordDelimiter` controls record boundaries; line breaks inside cells remain part of the value.

```ts
import { parseCsv, stringifyCsv } from 'simple-csv-tools';

const rows = parseCsv('\uFEFFid;note\r\n001;"first\r\nsecond"\r\n', {
  delimiter: ';',
  normalizeLineEndings: true,
});
const output = stringifyCsv(rows, {
  delimiter: '\t',
  quoteMode: 'all',
  recordDelimiter: '\r\n',
  addBom: true,
});

console.log(output.charCodeAt(0) === 0xfeff); // true
console.log(JSON.stringify(output.slice(1)));
// "\"id\"\t\"note\"\r\n\"001\"\t\"first\nsecond\"\r\n"
```

### Object rows

```ts
import { parseCsvObjects, stringifyCsvObjects } from 'simple-csv-tools';

const records = parseCsvObjects('name,score\nAda,10\n');
const output = stringifyCsvObjects(records);
process.stdout.write(output);
// name,score
// Ada,10
```

Supply `headers` to name columns and treat the first input row as data. With `header: false` and
no explicit headers, keys are `"1"`, `"2"`, and so on.

By default a repeated header name keeps its last value. Use `duplicateHeaders: 'rename'` to get
`name`, `name_2`, or `'error'` to reject the file.

Without explicit `headers`, `stringifyCsvObjects` uses keys in first-seen order.

#### Name headerless columns and fill missing cells

Assign headers to a file that has none, fill missing names, and choose the output order.
The identifier `001` stays a string throughout.

```ts
import { parseCsvObjects, stringifyCsvObjects } from 'simple-csv-tools';

const records = parseCsvObjects('001,Ada\n002\n', {
  headers: ['id', 'name'],
  missingValue: '',
});

process.stdout.write(stringifyCsvObjects(records, { headers: ['name', 'id'] }));
// name,id
// Ada,001
// ,002
```

Extra cells cause an error by default.
Set `extraColumns: 'ignore'` only when you intend to discard them.

#### Convert values and header names

`cast: true` converts numbers, booleans, and empty cells. Values that would lose information, such as
`007` or an integer above `Number.MAX_SAFE_INTEGER`, stay text. Pass a function to convert each cell yourself.

```ts
import { parseCsvObjects } from 'simple-csv-tools';

const records = parseCsvObjects(' ID ,Score,Active\n007,10,true\n', {
  cast: true,
  mapHeader: (name) => name.trim().toLowerCase(),
});
console.log(JSON.stringify(records)); // [{"id":"007","score":10,"active":true}]
```

### Streaming

```ts
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { parseCsvStream, stringifyCsvStream } from 'simple-csv-tools';

const rows = parseCsvStream(createReadStream('input.csv'));
await pipeline(stringifyCsvStream(rows), process.stdout);
```

`parseCsvStream` and `parseCsvObjectStream` accept iterables of bytes or text, such as Node and web streams.
`stringifyCsvStream` and `stringifyCsvObjectStream` accept iterables of rows or objects.
Streaming shares CSV option validation and record semantics with buffered parsing.

Use `for await` or an awaited pipeline to propagate errors and close upstream iteration on early exit.
The CLI's strict byte-decoding policy is separate from these public parser contracts.

#### Filter a stream without buffering the file

Keep the header and yield only rows that meet the score threshold.
Replace `Readable.from(...)` with `createReadStream('scores.csv')` for file input.

```ts
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { parseCsvStream, stringifyCsvStream } from 'simple-csv-tools';
import type { CsvRow } from 'simple-csv-tools';

async function* atLeast(rows: AsyncIterable<CsvRow>, minimum: number) {
  let scoreColumn: number | undefined;
  for await (const row of rows) {
    if (scoreColumn === undefined) {
      scoreColumn = row.indexOf('score');
      if (scoreColumn === -1) throw new Error('Missing score column');
      yield row;
    } else if (Number(row[scoreColumn]) >= minimum) {
      yield row;
    }
  }
}

const input = Readable.from([Buffer.from('name,score\nAda,10\nGrace,12\n')]);
const filtered = atLeast(parseCsvStream(input), 11);
await pipeline(stringifyCsvStream(filtered), process.stdout);
// name,score
// Grace,12
```

The generator processes one row at a time; the awaited pipeline propagates errors and backpressure.
Choose a separate validation policy if a score can be empty or nonnumeric.

### Transforms

```ts
import { filterRows, selectColumns, sortRows } from 'simple-csv-tools';

const table = {
  headers: ['name', 'score'],
  rows: [
    ['Ada', '10'],
    ['Grace', '12'],
  ],
};

const selected = selectColumns(table, ['name']);
const filtered = filterRows(table, (row) => Number(row[1]) >= 11);
const sorted = sortRows(table, { column: 'score', direction: 'descending', numeric: true });

console.log(JSON.stringify(selected.rows)); // [["Ada"],["Grace"]]
console.log(JSON.stringify(filtered.rows)); // [["Grace","12"]]
console.log(JSON.stringify(sorted.rows)); // [["Grace","12"],["Ada","10"]]
```

Table and row transforms return new arrays and leave inputs unchanged.

Joins and stacks reject rows with more cells than headers. They fill missing cells with empty strings.

Strict stacking preserves duplicate headers by position; union stacking rejects ambiguous duplicate
names. Right/full joins retain unmatched right keys in the selected left key column.

`inferCsvValue` returns `empty`, `boolean`, `integer`, `number`, `date`, or `text`.
`summarizeCsv` reports counts, empty cells, cardinality, kind, and numeric mean.

```ts
import { inferCsvValue, summarizeCsv } from 'simple-csv-tools';

console.log(inferCsvValue('42')); // integer
const [summary] = summarizeCsv({ headers: ['score'], rows: [['10'], ['12']] });
console.log(summary?.mean); // 11
```

Summary means use JavaScript numbers; use [schema decimals and local SQL](#exact-decimal) for exact
decimal totals.

#### Find duplicates and differences

`dedupeRows` keeps the first or last row per key. `diffCsvTables` compares two tables by key;
row order and column order do not matter.

```ts
import { dedupeRows, diffCsvTables } from 'simple-csv-tools';

const headers = ['id', 'qty'];
const before = {
  headers,
  rows: [
    ['1', '5'],
    ['2', '7'],
    ['2', '7'],
  ],
};
const after = {
  headers,
  rows: [
    ['1', '6'],
    ['2', '7'],
    ['3', '1'],
  ],
};

const unique = dedupeRows(before, { columns: ['id'] });
const diff = diffCsvTables(unique, after, { key: 'id' });
console.log(JSON.stringify(diff.changed)); // [{"key":["1"],"column":"qty","before":"5","after":"6"}]
console.log(JSON.stringify(diff.added.rows)); // [["3","1"]]
```

### Complete root API reference

| Function                                      | Returns                     | Purpose                                     |
| --------------------------------------------- | --------------------------- | ------------------------------------------- |
| `parseCsv(text, options?)`                    | `CsvRow[]`                  | Parse complete text, including header row.  |
| `stringifyCsv(rows, options?)`                | `string`                    | Serialize immutable rows.                   |
| `parseCsvStream(input, options?)`             | `AsyncIterable<CsvRow>`     | Parse UTF-8 chunks with bounded memory.     |
| `stringifyCsvStream(rows, options?)`          | `AsyncIterable<Uint8Array>` | Serialize async rows to UTF-8 chunks.       |
| `parseCsvObjects(text, options?)`             | `CsvObject[]`               | Parse header-keyed records.                 |
| `parseCsvObjectStream(input, options?)`       | `AsyncIterable<CsvObject>`  | Parse header-keyed records from chunks.     |
| `stringifyCsvObjects(objects, options?)`      | `string`                    | Serialize records using deterministic keys. |
| `stringifyCsvObjectStream(objects, options?)` | `AsyncIterable<Uint8Array>` | Serialize records to UTF-8 chunks.          |
| `selectColumns(table, columns)`               | `CsvTableData`              | Select and reorder columns.                 |
| `filterRows(table, predicate)`                | `CsvTableData`              | Retain rows accepted by a predicate.        |
| `cleanRows(rows, options?)`                   | `CsvRow[]`                  | Trim and normalize ragged rows.             |
| `joinCsvTables(left, right, options)`         | `CsvTableData`              | Join two tables by key.                     |
| `stackCsvTables(tables, options?)`            | `CsvTableData`              | Stack matching or unioned schemas.          |
| `sortRows(table, options)`                    | `CsvTableData`              | Stable-sort by one or more columns.         |
| `renameColumns(table, names)`                 | `CsvTableData`              | Rename columns with `{ old: 'new' }`.       |
| `dedupeRows(table, options?)`                 | `CsvTableData`              | Remove repeated rows.                       |
| `diffCsvTables(before, after, options?)`      | `CsvDiff`                   | List added, removed, and changed rows.      |
| `transposeTable(table)`                       | `CsvTableData`              | Swap rows and columns.                      |
| `inferCsvValue(value)`                        | `CsvValueKind`              | Classify one scalar value.                  |
| `summarizeCsv(table)`                         | `CsvColumnSummary[]`        | Calculate per-column summary data.          |

#### `CsvParseOptions`

Used by `parseCsv`, `parseCsvStream`, `parseCsvObjects`, and `parseCsvObjectStream`.

| Option                 | Type           | Default     | Description                                                          | Example     |
| ---------------------- | -------------- | ----------- | -------------------------------------------------------------------- | ----------- |
| `delimiter`            | `string`       | `','`       | One-character field delimiter, or `'auto'` to detect it.             | `';'`       |
| `quote`                | `string`       | `'"'`       | One-character quote marker.                                          | `'"'`       |
| `escape`               | `string`       | —           | One-character escape marker.                                         | `'\\'`      |
| `quoteMode`            | `CsvQuoteMode` | `'minimal'` | `minimal`, `all`, `non-numeric`, `none`, `strings`, or `not-null`.   | `'none'`    |
| `doubleQuote`          | `boolean`      | `true`      | Treat doubled quote markers as one escaped quote.                    | `false`     |
| `skipInitialSpace`     | `boolean`      | `false`     | Ignore spaces immediately following delimiters.                      | `true`      |
| `skipLines`            | `number`       | `0`         | Skip physical lines before parsing.                                  | `2`         |
| `sniffLimit`           | `number`       | —           | Detect delimiter from N characters; `-1` reads all, `0` disables it. | `4096`      |
| `sniffBeforeSkipLines` | `boolean`      | `false`     | Include skipped lines in delimiter detection.                        | `true`      |
| `maxFieldSize`         | `number`       | —           | Reject decoded fields longer than this size.                         | `1_000_000` |
| `normalizeLineEndings` | `boolean`      | `false`     | Normalize CRLF and CR input to LF before parsing.                    | `true`      |
| `trim`                 | `boolean`      | `false`     | Remove whitespace around cells and header names.                     | `true`      |
| `skipEmptyRows`        | `boolean`      | `false`     | Leave out records whose cells are all empty.                         | `true`      |
| `strict`               | `boolean`      | `false`     | Reject broken quotes and rows of a different width.                  | `true`      |

#### `CsvStringifyOptions`

Used by `stringifyCsv`, `stringifyCsvStream`, `stringifyCsvObjects`, and `stringifyCsvObjectStream`.

| Option            | Type           | Default     | Description                                                        | Example  |
| ----------------- | -------------- | ----------- | ------------------------------------------------------------------ | -------- |
| `delimiter`       | `string`       | `','`       | One-character field delimiter.                                     | `'\t'`   |
| `quote`           | `string`       | `'"'`       | One-character quote marker.                                        | `'"'`    |
| `escape`          | `string`       | —           | One-character escape marker.                                       | `'\\'`   |
| `quoteMode`       | `CsvQuoteMode` | `'minimal'` | `minimal`, `all`, `non-numeric`, `none`, `strings`, or `not-null`. | `'all'`  |
| `doubleQuote`     | `boolean`      | `true`      | Escape quote markers by doubling them.                             | `false`  |
| `recordDelimiter` | `string`       | `'\n'`      | Text emitted between records.                                      | `'\r\n'` |
| `addBom`          | `boolean`      | `false`     | Prefix output with a UTF-8 BOM.                                    | `true`   |
| `escapeFormulas`  | `boolean`      | `false`     | Put `'` before text that a spreadsheet would run as a formula.     | `true`   |

#### Object-row options

`CsvObjectParseOptions` includes every `CsvParseOptions` field. `CsvObjectStringifyOptions`
includes every `CsvStringifyOptions` field.

| Option             | Accepted by         | Type                               | Default    | Description                                                    | Example                 |
| ------------------ | ------------------- | ---------------------------------- | ---------- | -------------------------------------------------------------- | ----------------------- |
| `header`           | Parse and stringify | `boolean`                          | `true`     | Consume or emit a property-name row.                           | `false`                 |
| `headers`          | Parse and stringify | `readonly string[]`                | Discovered | Explicit property names and output order.                      | `['id', 'name']`        |
| `extraColumns`     | Parse               | `'error' \| 'ignore'`              | `'error'`  | Handling for cells beyond known headers.                       | `'ignore'`              |
| `missingValue`     | Parse               | `string \| null`                   | `null`     | Value assigned when a row lacks a known cell.                  | `''`                    |
| `mapHeader`        | Parse               | `(name, column) => string \| null` | —          | Change a header name; `null` leaves the column out.            | `(name) => name.trim()` |
| `duplicateHeaders` | Parse               | `'last' \| 'rename' \| 'error'`    | `'last'`   | Handling of repeated header names.                             | `'rename'`              |
| `cast`             | Parse               | `boolean \| (value, context) => T` | `false`    | Convert values; the context has `header`, `column`, and `row`. | `true`                  |

#### Transform options

Column numbers in TypeScript APIs are zero-based. Names use exact header text.
`sortRows` also accepts an array of options; later entries order rows that are equal in the earlier ones.

| Function         | Option      | Type                                     | Default       | Description                                              | Example        |
| ---------------- | ----------- | ---------------------------------------- | ------------- | -------------------------------------------------------- | -------------- |
| `cleanRows`      | `width`     | `number`                                 | Widest row    | Output width; extra cells are removed.                   | `3`            |
| `cleanRows`      | `fill`      | `string`                                 | `''`          | Value appended to short rows.                            | `'0'`          |
| `cleanRows`      | `trim`      | `boolean`                                | `false`       | Trim surrounding cell whitespace.                        | `true`         |
| `joinCsvTables`  | `leftKey`   | `string \| number`                       | **Required**  | Left-table join column.                                  | `'id'`         |
| `joinCsvTables`  | `rightKey`  | `string \| number`                       | `leftKey`     | Right-table join column.                                 | `'user_id'`    |
| `joinCsvTables`  | `kind`      | `'inner' \| 'left' \| 'right' \| 'full'` | `'inner'`     | Unmatched-row policy.                                    | `'left'`       |
| `stackCsvTables` | `mode`      | `'strict' \| 'union'`                    | `'strict'`    | Require equal headers or align a union.                  | `'union'`      |
| `sortRows`       | `column`    | `string \| number`                       | **Required**  | Sort column.                                             | `'score'`      |
| `sortRows`       | `direction` | `'ascending' \| 'descending'`            | `'ascending'` | Sort direction.                                          | `'descending'` |
| `sortRows`       | `numeric`   | `boolean`                                | `false`       | Compare numbers exactly; text, then empty cells go last. | `true`         |
| `dedupeRows`     | `columns`   | `readonly (string \| number)[]`          | All columns   | Columns that identify a row.                             | `['id']`       |
| `dedupeRows`     | `keep`      | `'first' \| 'last'`                      | `'first'`     | Which of the repeated rows stays.                        | `'last'`       |
| `diffCsvTables`  | `key`       | `string \| number` or an array           | Whole row     | Columns that identify a row in both tables.              | `'id'`         |

```ts
import { cleanRows, joinCsvTables, stackCsvTables } from 'simple-csv-tools';

const normalized = cleanRows([[' Ada ', '10'], ['Grace']], {
  width: 2,
  fill: '0',
  trim: true,
});

const joined = joinCsvTables(
  { headers: ['id', 'name'], rows: [['1', 'Ada']] },
  { headers: ['id', 'score'], rows: [['1', '10']] },
  { leftKey: 'id', kind: 'left' },
);

const stacked = stackCsvTables(
  [
    { headers: ['name'], rows: [['Ada']] },
    { headers: ['score'], rows: [['10']] },
  ],
  { mode: 'union' },
);

console.log(JSON.stringify(normalized)); // [["Ada","10"],["Grace","0"]]
console.log(JSON.stringify(joined.rows)); // [["1","Ada","10"]]
console.log(JSON.stringify(stacked.rows)); // [["Ada",""],["","10"]]
```

### Errors

The root exports `CsvTypeError`, `CsvRangeError`, `CsvParseError`, `CsvIoError`, and `CsvSqlError`.
These classes have stable `code` values.

Location-aware errors may include `path`, `line`, and `column`; wrapped failures retain `cause`.
Keep an unknown-error fallback: some writer and format-adapter failures have no `code`.

Error codes are `ERR_CSV_INVALID_TYPE`, `ERR_CSV_INVALID_VALUE`, `ERR_CSV_PARSE`, `ERR_CSV_IO`,
and `ERR_CSV_SQL`.

```ts
import { CsvRangeError, selectColumns } from 'simple-csv-tools';

try {
  selectColumns({ headers: ['name'], rows: [['Ada']] }, ['missing']);
} catch (error) {
  if (!(error instanceof CsvRangeError)) throw error;
  console.log(error.code); // ERR_CSV_INVALID_VALUE
}
```

### Conversion subpath

`simple-csv-tools/convert` also exports `FixedWidthError`, `FixedWidthDecodeError`, and
`GeoJsonConversionError` alongside the functions and types listed below.

The root CSV entrypoint avoids spreadsheet backends; `/convert` loads format adapters, including the
legacy XLS dependency. See [native codec requirements](#dependencies) for CLI startup.

#### Complete conversion reference

| Export                                                 | Purpose                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `SchemaDecoder(header)`                                | Resolve columns in a CSV-formatted fixed-width schema.        |
| `FixedWidthRowParser(schema)`                          | Parse fixed-width lines or dictionaries.                      |
| `FixedWidthReader(input, schema, encoding?)`           | Iterate header-first fixed-width rows.                        |
| `fixedWidthRows(input, schema, options?)`              | Materialize header-first fixed-width rows.                    |
| `fixedWidthRowsAsync(input, schema, options?)`         | Stream fixed-width byte chunks with bounded memory.           |
| `fixedWidthEncodingSupportsStrictStreaming(encoding)`  | Test whether strict incremental decoding is available.        |
| `fixedToCsv(input, schema, options?)`                  | Convert fixed-width input to CSV text or writer chunks.       |
| `guessFormat(filename)`                                | Infer `csv`, `dbf`, `fixed`, `json`, `ods`, `xls`, or `xlsx`. |
| `geoJsonToRows(value)` / `geoJsonTextToRows(text)`     | Convert a FeatureCollection to header-first rows.             |
| `geoJsonToCsv(value)` / `geoJsonTextToCsv(text)`       | Convert a FeatureCollection to CSV text.                      |
| `readDbfTable(path, cwd, encoding?)`                   | Read DBF plus required memo sidecars from disk.               |
| `readXlsWorkbook(path, cwd, encoding?, inputOptions?)` | Read a legacy XLS workbook.                                   |
| `readXlsxWorkbook(path, cwd, options?)`                | Read an XLSX workbook from a path or injected stdin.          |
| `readOdsWorkbook(path, cwd, options?)`                 | Read an OpenDocument (LibreOffice) spreadsheet.               |
| `decompressZstandardBuffer(buffer, builtIn?)`          | Decompress one Zstandard frame.                               |

#### Convert fixed-width records

Fixed-width schemas require a CSV header with exact `column`, `start`, and `length` names.
`column` names the output fields.

A first `start` value of `1` selects one-based offsets; any other first value selects zero-based offsets.

```ts
import { fixedToCsv } from 'simple-csv-tools/convert';

const schema = 'column,start,length\nname,0,8\nscore,8,3\n';
const output = fixedToCsv('Ada     010\nGrace   012\n', schema);
process.stdout.write(output);
// name,score
// Ada,010
// Grace,012
```

#### Stream fixed-width records to CSV

Save these records as `customers.fixed`; names occupy eight characters and scores occupy three.

```text
Ada     010
Grace   012
```

```ts
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { stringifyCsvStream } from 'simple-csv-tools';
import { fixedWidthRowsAsync } from 'simple-csv-tools/convert';

const schema = 'column,start,length\nname,0,8\nscore,8,3\n';
const rows = fixedWidthRowsAsync(createReadStream('customers.fixed'), schema, {
  encoding: 'utf-8',
});
await pipeline(stringifyCsvStream(rows), process.stdout);
// name,score
// Ada,010
// Grace,012
```

Use `fixedWidthRowsAsync` for incremental input.
The `fixedToCsv` callback receives output chunks after rows have been buffered.

#### Conversion options

| Option                | Accepted by                                           | Type                      | Default   | Description                                       | Example                                  |
| --------------------- | ----------------------------------------------------- | ------------------------- | --------- | ------------------------------------------------- | ---------------------------------------- |
| `skipLines`           | `fixedWidthRows`, `fixedWidthRowsAsync`, `fixedToCsv` | `number`                  | `0`       | Ignore leading input lines.                       | `1`                                      |
| `encoding`            | `fixedWidthRows`, `fixedWidthRowsAsync`, `fixedToCsv` | `string`                  | `'utf-8'` | Decode byte input with this encoding.             | `'utf-8'`                                |
| `stripNullCharacters` | `fixedWidthRowsAsync`                                 | `boolean`                 | `false`   | Remove decoded NUL characters.                    | `true`                                   |
| `write`               | `fixedToCsv`                                          | `(chunk: string) => void` | —         | Receive output chunks; return value becomes `''`. | `(chunk) => process.stdout.write(chunk)` |
| `resetDimensions`     | `readXlsxWorkbook`                                    | `boolean`                 | `false`   | Recalculate worksheet dimensions from cells.      | `true`                                   |

| Function           | Argument           | Default   | Notes                                                        |
| ------------------ | ------------------ | --------- | ------------------------------------------------------------ |
| `FixedWidthReader` | `encoding`         | `'utf-8'` | Third constructor argument for encoded chunks.               |
| `readDbfTable`     | `encoding`         | `'utf-8'` | DBF requires a filename because memo sidecars may be needed. |
| `readXlsWorkbook`  | `encodingOverride` | —         | Legacy codepage name such as `cp1252` or `windows-1250`.     |
| `readXlsxWorkbook` | `pathOrDash`       | —         | Filename, `'-'`, or `undefined` with injected stdin.         |

#### Convert GeoJSON properties to CSV

```ts
import { geoJsonTextToCsv } from 'simple-csv-tools/convert';

const csv = geoJsonTextToCsv(
  JSON.stringify({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: { name: 'Ada' }, geometry: null }],
  }),
);
process.stdout.write(csv);
// id,name,geojson,type,longitude,latitude
// ,Ada,null,,,
```

#### Read an XLSX workbook

```ts
import { readFile } from 'node:fs/promises';
import { readXlsxWorkbook } from 'simple-csv-tools/convert';

const workbook = await readXlsxWorkbook('-', process.cwd(), {
  stdinBuffer: await readFile('customers.xlsx'),
  resetDimensions: true,
});
console.log(workbook.sheets.map((sheet) => sheet.name).join(', '));
```

All workbook readers accept `stdin`, `stdinBuffer`, `readStdin`, and `readStdinBuffer` source options.

The lazy providers return `Promise<string | undefined>` and `Promise<Buffer | undefined>`,
respectively. Prefer byte buffers for binary workbooks.

Pass source options as the fourth argument for XLS or the third for XLSX and ODS.
Returned `sheets` contain each sheet's `name` and header-first `rows`.

### SQL subpath

```ts
import { querySqlite } from 'simple-csv-tools/sql';

const result = await querySqlite(':memory:', 'select 1 as value');
console.log(String(result?.rows[0]?.[0])); // 1
```

Results have `{ headers: string[], rows: SqlCell[][] }`; statements without result columns return
`undefined`. SQLite integer cells use `bigint` to preserve values above `Number.MAX_SAFE_INTEGER`.

`SqlCell` can also contain strings, numbers, booleans, dates, byte arrays, and null. Convert bigint
cells before JSON serialization; converting them to JavaScript numbers can lose precision.

#### Serialize large SQL integers as JSON

Use a JSON replacer to write bigint cells as decimal strings.
This preserves every digit and avoids `JSON.stringify` errors.

```ts
import { querySqlite } from 'simple-csv-tools/sql';

const result = await querySqlite(':memory:', 'SELECT 9007199254740993 AS id');
const json = JSON.stringify(result, (_key, value: unknown) =>
  typeof value === 'bigint' ? value.toString() : value,
);
console.log(json);
// {"headers":["id"],"rows":[["9007199254740993"]]}
```

#### External database drivers

`simple-csv-tools/sql` exports SQL error classes alongside the functions and types listed below.
External drivers are optional and load only for matching connection strings:

```sh
npm install pg       # PostgreSQL
npm install mysql2   # MySQL
npm install mssql    # Microsoft SQL Server
npm install oracledb # Oracle Database
```

#### Complete SQL reference

| Function                                             | Result                                 | Purpose                                       |
| ---------------------------------------------------- | -------------------------------------- | --------------------------------------------- |
| `detectSqlBackend(connectionString)`                 | `SqlBackend \| undefined`              | Detect a supported external URI family.       |
| `querySql(connectionString, query, options?)`        | `Promise<SqlQueryResult \| undefined>` | Buffer one external query result.             |
| `streamSql(connectionString, query, options?)`       | `AsyncIterable<SqlQueryEvent>`         | Stream headers then rows from an external DB. |
| `executeSql(connectionString, statements, options?)` | `Promise<void>`                        | Execute statements in one transaction.        |
| `querySqlite(path, query)`                           | `Promise<SqlQueryResult \| undefined>` | Buffer one local SQLite query result.         |

| `SqlQueryOptions` field | Type                                                  | Default | Description                                          | Example |
| ----------------------- | ----------------------------------------------------- | ------- | ---------------------------------------------------- | ------- |
| `batchSize`             | `number`                                              | `100`   | Positive row batch size used by `streamSql`.         | `500`   |
| `oracleThickMode`       | `true \| Record<string, string \| number \| boolean>` | —       | Enable Oracle thick mode and optional init settings. | `true`  |

Streaming external queries emit one `{ kind: 'headers', headers }` event followed by
`{ kind: 'row', row }` events.

Calling this function requires a running PostgreSQL server and the `pg` driver.
Package checks type-check its contract without connecting to a server.

```ts
import { streamSql } from 'simple-csv-tools/sql';

export async function printUserIds(connectionString: string): Promise<void> {
  for await (const event of streamSql(connectionString, 'select id from users', {
    batchSize: 500,
  })) {
    if (event.kind === 'row') console.log(event.row);
  }
}
```

### Public type reference

| Entry point                | Exported types                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `simple-csv-tools`         | `CsvRow`, `CsvObject`, `CsvScalar`, `CsvChunks`, `CsvQuoteMode`, `CsvParseOptions`, `CsvStringifyOptions`, `CsvObjectParseOptions`, `CsvObjectStringifyOptions`, `CsvCast`, `CsvCastOptions`, `CsvCellContext`, `CsvTableData`, `CsvColumn`, `CsvJoinKind`, `JoinCsvOptions`, `StackCsvOptions`, `SortCsvOptions`, `CleanCsvOptions`, `DedupeCsvOptions`, `DiffCsvOptions`, `CsvDiff`, `CsvCellChange`, `CsvValueKind`, `CsvColumnSummary`, `CsvErrorCode`, `CsvErrorOptions` |
| `simple-csv-tools/convert` | `GuessableInputFormat`, `FixedWidthField`, `FixedWidthOptions`, `FixedWidthAsyncOptions`, `FixedWidthInput`, `FixedToCsvOptions`, `GeoJsonCsvCell`, `GeoJsonCsvRow`, `GeoJsonGeometry`, `GeoJsonFeature`, `GeoJsonFeatureCollection`, `DbfTable`, `XlsSheet`, `XlsWorkbook`, `XlsxSheet`, `XlsxWorkbook`                                                                                                                                                                      |
| `simple-csv-tools/sql`     | `SqlCell`, `SqlQueryResult`, `SqlQueryEvent`, `SqlBackend`, `SqlQueryOptions`                                                                                                                                                                                                                                                                                                                                                                                                 |

## CLI reference

### Shared CLI options

Commands read a file or CSV from stdin unless noted otherwise; use `-` for stdin where supported.
Each command links to its shared options.

#### CSV input and display

| Option                     | Value/default | Description                                                                 |
| -------------------------- | ------------- | --------------------------------------------------------------------------- |
| `-h`, `--help`             | —             | Print command help and exit.                                                |
| `-V`, `--version`          | —             | Print version and exit.                                                     |
| `-d`, `--delimiter`        | One character | Set input delimiter.                                                        |
| `-t`, `--tabs`             | `false`       | Use tab input; overrides `--delimiter`.                                     |
| `-q`, `--quotechar`        | One character | Set input quote marker.                                                     |
| `-u`, `--quoting`          | `0..5`        | `0` minimal, `1` all, `2` non-numeric, `3` none, `4` strings, `5` not-null. |
| `-b`, `--no-doublequote`   | `false`       | Disable doubled-quote escaping.                                             |
| `-p`, `--escapechar`       | One character | Escape delimiter or quote characters.                                       |
| `-z`, `--maxfieldsize`     | Integer       | Maximum decoded field length.                                               |
| `-e`, `--encoding`         | `'utf-8-sig'` | Decode input using this character encoding.                                 |
| `-S`, `--skipinitialspace` | `false`       | Ignore whitespace immediately after delimiters.                             |
| `-H`, `--no-header-row`    | `false`       | Treat all rows as data and generate `a,b,c,...` headers.                    |
| `-K`, `--skip-lines`       | `0`           | Skip physical lines before the header.                                      |
| `-v`, `--verbose`          | `false`       | Print detailed stack traces for errors.                                     |
| `-l`, `--linenumbers`      | `false`       | Add a line-number column; numbering depends on the command.                 |
| `--add-bom`                | `false`       | Prefix CSV output with UTF-8 BOM.                                           |
| `--zero`                   | `false`       | Interpret and display column numbers as zero-based.                         |

CSV text input uses `--encoding`, then `SIMPLE_CSV_TOOLS_ENCODING`, then `utf-8-sig`.
This order applies to files, stdin, and schema-backed stack/SQL workflows.

Input that starts with a UTF-16 byte order mark, such as "Unicode Text" from Excel, is read as UTF-16
when no encoding is set.

Column options accept names, numbers, and ranges: `1,id,3-5`. Put a name that contains a comma, or that
looks like a number, in double quotes: `-c '"Last, First","2026"'`.

A mistyped long option prints the closest known one.

Streaming UTF-8 rejects malformed bytes and incomplete characters at EOF instead of inserting `�`.
Other encodings use buffered decoding.

Errors may occur after stdout has received data.
With `--output`, an error discards the temporary file without publishing partial results.

#### Type inference

Join, JSON, look, sort, SQL, stat, and in2csv's CSV input support type inference.
Stack and SQL schema workflows also accept the listed locale/null flags.

| Option                 | Value/default         | Description                                                                              |
| ---------------------- | --------------------- | ---------------------------------------------------------------------------------------- |
| `-L`, `--locale`       | `'en_US'`             | Parse locale-formatted numbers.                                                          |
| `--blanks`             | `false`               | Keep common null-like text as values instead of converting to NULL.                      |
| `--null-value`         | Repeatable string     | Add a value converted to NULL.                                                           |
| `--date-format`        | Format string         | Parse dates using a `strptime`-style format.                                             |
| `--datetime-format`    | Format string         | Parse datetimes using a `strptime`-style format.                                         |
| `--no-leading-zeroes`  | `false`               | Keep numeric-looking values with leading zeroes as text.                                 |
| `-y`, `--snifflimit`   | `1024`                | Sample size for detecting `,`, `;`, tab, or `\|`; `0` disables and `-1` reads all input. |
| `-I`, `--no-inference` | `false`               | Disable scalar inference and its locale/date options.                                    |
| `--text-columns`       | Selectors; repeatable | Keep these columns as exact text, including `007` and `NA`; infer the others.            |

#### Schema and manifest workflow

`simple-csv-stack` and `simple-csv-sql` accept these exact options.

| Option            | Value/default             | Description                                                        |
| ----------------- | ------------------------- | ------------------------------------------------------------------ |
| `--schema`        | JSON file                 | Apply explicit column types.                                       |
| `--strict-schema` | `false`                   | Reject columns absent from `--schema`.                             |
| `--infer-schema`  | `false`                   | Infer columns absent from `--schema`.                              |
| `--on-invalid`    | `fail`, `skip`, `collect` | Invalid-record policy; default `fail`.                             |
| `--allow-invalid` | `false`                   | Exit `0`, not `3`, after skipped or collected records.             |
| `--rejects`       | JSONL file                | Atomic reject output; required by `--on-invalid collect`.          |
| `-L`, `--locale`  | Locale                    | Parse decimal separators and grouping.                             |
| `--blanks`        | `false`                   | Treat blank typed cells as values instead of default NULL.         |
| `--null-value`    | Repeatable string         | Add an explicit NULL token.                                        |
| `--inputs`        | CSV manifest              | Read ordered paths and metadata from a manifest.                   |
| `--path-column`   | Column name               | Manifest column containing source paths; required with `--inputs`. |
| `--metadata`      | Comma-separated names     | Manifest columns copied into every source record.                  |

#### Atomic file output

The fifteen non-interactive commands accept these exact runner options:

```sh
simple-csv-stack first.csv second.csv --output reports/stacked.csv --mkdir
simple-csv-sql lines.csv --query-file report.sql --output details.csv
```

- Omit `--output`, or use `--output -`, to keep stdout.
- Output is written to a sibling temporary file, synced, closed, then published atomically.
- Existing files and symlinks cause an error before command work. `--force` replaces the directory
  entry without writing through a symlink.
- `--mkdir` creates missing parent directories.
- `--output`, `--output=...`, `--force`, and `--mkdir` are recognized exactly before `--`; they do
  not participate in long-option abbreviation. `--out` is not an output alias.
- `--help` and `--version` always use stdout. The `simple-csv-js` REPL does not support file output.

Atomic output does not reduce memory use.
Buffered commands still buffer data; streaming commands write temporary output with bounded memory.

### Complete command reference

Tables list command-specific options; links lead to shared options.
The fifteen non-interactive commands include these options in `--help`; `simple-csv-js` has brief help
and a full reference here.

#### `simple-csv-clean`

Shared options: [CSV input and display](#csv-input-and-display) and [atomic file output](#atomic-file-output).

```sh
simple-csv-clean [options] [FILE]
printf 'name,score\nAda,10\nGrace\n' | simple-csv-clean --length-mismatch
```

Errors produce diagnostics on stderr and exit `1`; CSV output goes to stdout.
The first record is always a header; `--no-header-row` is accepted but ignored.

| Option                      | Value/default | Description                                            |
| --------------------------- | ------------- | ------------------------------------------------------ |
| `--length-mismatch`         | `false`       | Report rows shorter or longer than header.             |
| `--empty-columns`           | `false`       | Report columns empty in every data row.                |
| `-a`, `--enable-all-checks` | `false`       | Enable all error checks.                               |
| `--omit-error-rows`         | `false`       | Exclude rows containing errors from CSV stdout.        |
| `--label`                   | String        | Add label to diagnostic rows; `-` uses input filename. |
| `--header-normalize-space`  | `false`       | Trim header cells and collapse whitespace runs.        |
| `--join-short-rows`         | `false`       | Merge consecutive short rows.                          |
| `--separator`               | `'\n'`        | Text joining short rows.                               |
| `--fill-short-rows`         | `false`       | Append cells to short rows.                            |
| `--fillvalue`               | Empty         | Value appended by `--fill-short-rows`.                 |

#### `simple-csv-cut`

Shared options: [CSV input and display](#csv-input-and-display) and [atomic file output](#atomic-file-output).

```sh
simple-csv-cut [options] [FILE]
printf 'name,score\nAda,10\nGrace,12\n' | simple-csv-cut --columns score,name
```

| Option                      | Value/default        | Description                                           |
| --------------------------- | -------------------- | ----------------------------------------------------- |
| `-n`, `--names`             | `false`              | Print column numbers and names, then exit.            |
| `-c`, `--columns`           | Selectors; all       | Names, numbers, or ranges such as `1,id,3-5`.         |
| `-C`, `--not-columns`       | Selectors; none      | Exclude names, numbers, or ranges.                    |
| `-x`, `--delete-empty-rows` | `false`              | Remove rows empty after projection.                   |
| `--rename`                  | Repeatable `OLD=NEW` | Rename a written column.                              |
| `--offset`                  | `0`                  | Skip this many data rows.                             |
| `--limit`                   | All rows             | Write at most this many data rows, then stop reading. |

#### `simple-csv-dedupe`

Remove repeated rows and keep the order of the others.
Shared options: [CSV input and display](#csv-input-and-display) and [atomic file output](#atomic-file-output).

```sh
simple-csv-dedupe [options] [FILE]
printf 'email,page\na@x,home\nb@x,home\na@x,docs\n' | simple-csv-dedupe --columns email --keep last
```

| Option            | Value/default            | Description                         |
| ----------------- | ------------------------ | ----------------------------------- |
| `-c`, `--columns` | Selectors; all           | Columns that identify a row.        |
| `--keep`          | `first`, `last`; `first` | Which of the repeated rows to keep. |

Cells are compared as text, so `1` and `1.0` differ. Rows stream; memory grows with the number of
different keys.

#### `simple-csv-diff`

List the differences between two files as CSV. Row order, column order, and delimiters do not matter.
Shared options: [CSV input and display](#csv-input-and-display), `-y, --snifflimit`, and [atomic file output](#atomic-file-output).

```sh
simple-csv-diff [options] BEFORE AFTER
simple-csv-diff --columns id january.csv february.csv
```

| Option            | Value/default        | Description                                |
| ----------------- | -------------------- | ------------------------------------------ |
| `-c`, `--columns` | Selectors; whole row | Columns that identify a row in both files. |
| `--exit-code`     | `false`              | Exit `3` when the files differ.            |

With a key, the output has one row per cell. Here Ann has a new age, Bob is gone, and Dan is new:

```csv
change,id,column,before,after
removed,2,name,Bob,
removed,2,age,30,
changed,1,age,20,21
added,4,age,,50
added,4,name,,Dan
```

A column that only one file has gives one `column-added` or `column-removed` row.

Without a key, whole rows are compared, so a changed row appears as one `removed` and one `added` row,
and both files need the same columns. A repeated key is an error. Cells are compared as text.

#### `simple-csv-format`

Shared options: [CSV input and display](#csv-input-and-display) and [atomic file output](#atomic-file-output).
Use `-L, --locale` for formatted numeric input.

```sh
simple-csv-format [options] [FILE]
printf 'name,score\nAda,10\n' | simple-csv-format --out-tabs
```

| Option                       | Value/default | Description                                                    |
| ---------------------------- | ------------- | -------------------------------------------------------------- |
| `-E`, `--skip-header`        | `false`       | Omit output header.                                            |
| `-D`, `--out-delimiter`      | Character     | Set output delimiter.                                          |
| `-T`, `--out-tabs`           | `false`       | Use tab output; overrides `--out-delimiter`.                   |
| `-A`, `--out-asv`            | `false`       | Use ASCII unit/record separators; overrides delimiter options. |
| `-Q`, `--out-quotechar`      | Character     | Set output quote marker.                                       |
| `-U`, `--out-quoting`        | `0..5`        | Set output quoting mode.                                       |
| `-B`, `--out-no-doublequote` | `false`       | Disable doubled quotes in output.                              |
| `-P`, `--out-escapechar`     | Character     | Set output escape marker.                                      |
| `-M`, `--out-lineterminator` | String        | Set output record delimiter.                                   |
| `--escape-formulas`          | `false`       | Put `'` before text that a spreadsheet would run as a formula. |
| `--transpose`                | `false`       | Swap rows and columns; buffers the input.                      |

#### `simple-csv-grep`

Shared options: [CSV input and display](#csv-input-and-display) and [atomic file output](#atomic-file-output).

Specify `--columns` unless using `--names`.
For combined matchers, a non-empty `--regex` takes precedence over `--file`, then `--match`.

```sh
simple-csv-grep [options] [FILE]
printf 'name,status\napi,ok\nworker,fail\n' | simple-csv-grep --columns status --match fail
```

| Option                 | Value/default | Description                                                      |
| ---------------------- | ------------- | ---------------------------------------------------------------- |
| `-n`, `--names`        | `false`       | Print column numbers and names, then exit.                       |
| `-c`, `--columns`      | Selectors     | Search only selected names, numbers, or ranges.                  |
| `-m`, `--match`        | String        | Match cells containing this substring.                           |
| `-r`, `--regex`        | Pattern       | JavaScript `RegExp` source.                                      |
| `-f`, `--file`         | Path          | Match cells against newline-separated exact values.              |
| `-i`, `--invert-match` | `false`       | Return non-matching rows.                                        |
| `-a`, `--any-match`    | `false`       | Match any selected cell instead of requiring all selected cells. |
| `--ignore-case`        | `false`       | Ignore letter case in `--match`, `--regex`, and `--file`.        |

#### `simple-csv-join`

Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
and [atomic file output](#atomic-file-output).

```sh
simple-csv-join [options] FILE [FILE ...]
simple-csv-join --columns customer_id customers.csv orders.csv --left
```

| Option            | Value/default | Description                                             |
| ----------------- | ------------- | ------------------------------------------------------- |
| `-c`, `--columns` | Selectors     | Join keys; one selector per file or shared selector.    |
| `--outer`         | `false`       | Full outer join.                                        |
| `--left`          | `false`       | Left outer join; chains from left for multiple files.   |
| `--right`         | `false`       | Right outer join; chains from right for multiple files. |

With `--columns`, joins default to inner; without it, columns are joined by row position with empty cells
for shorter inputs. A single file is parsed and serialized; inference and formatting still apply.

`--left` and `--right` conflict; `--outer` takes precedence over either.

#### `simple-csv-js`

Load a file into a native JavaScript REPL for trusted code; CSV dialect, encoding, header, locale,
null, and date flags apply where relevant.
The file is required because stdin belongs to the REPL; CSV stdin and [atomic file output](#atomic-file-output)
are unavailable.

```sh
simple-csv-js [options] FILE
simple-csv-js --dict data.csv
```

| Option                 | Value/default | REPL global and behavior                                           |
| ---------------------- | ------------- | ------------------------------------------------------------------ |
| `--dict`               | `false`       | Expose `reader` yielding objects; requires header.                 |
| `--typed`              | `false`       | Expose `table` with `columnNames`, `columnTypes`, and object rows. |
| `-I`, `--no-inference` | `false`       | Make every `table.columnTypes` entry `text`.                       |

Without `--dict`, `reader` yields arrays; read with `reader.next()` or `[...reader]` and exit with `.exit`
or Ctrl-D. `--no-number-ellipsis` is accepted but has no effect.

#### `simple-csv-json`

Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
and [atomic file output](#atomic-file-output).

```sh
simple-csv-json [options] [FILE]
printf 'name,score\nAda,10\n' | simple-csv-json --indent 2
```

| Option           | Value/default | Description                                                                   |
| ---------------- | ------------- | ----------------------------------------------------------------------------- |
| `-i`, `--indent` | Integer       | JSON indentation spaces.                                                      |
| `-k`, `--key`    | Column        | Key output object by unique column; also sets GeoJSON feature ID.             |
| `--stream`       | `false`       | Emit one JSON object per line.                                                |
| `--integers`     | `false`       | Write whole numbers as `1`, not `1.0`, also in columns with only `0` and `1`. |
| `--lat`          | Column        | Latitude column; requires `--lon` and enables GeoJSON.                        |
| `--lon`          | Column        | Longitude column; requires `--lat` and enables GeoJSON.                       |
| `--type`         | Column        | GeoJSON geometry type column.                                                 |
| `--geometry`     | Column        | GeoJSON geometry object column.                                               |
| `--crs`          | String        | Coordinate reference system included in GeoJSON.                              |
| `--no-bbox`      | `false`       | Omit calculated GeoJSON bounding box.                                         |

#### `simple-csv-look`

Preview CSV as a Unicode table.
Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
and [atomic file output](#atomic-file-output).

```sh
simple-csv-look [options] [FILE]
printf 'name,score\nAda,10\nGrace,12\n' | simple-csv-look --max-rows 1
```

| Option                 | Value/default | Description                                           |
| ---------------------- | ------------- | ----------------------------------------------------- |
| `--max-rows`           | Integer       | Maximum displayed data rows.                          |
| `--max-columns`        | Integer       | Maximum displayed columns.                            |
| `--max-column-width`   | Integer       | Truncate wider cells with ellipsis.                   |
| `--max-precision`      | Integer       | Maximum decimal places before ellipsis.               |
| `--no-number-ellipsis` | `false`       | Suppress numeric ellipsis after precision truncation. |

#### `simple-csv-sort`

Sort rows by one or more columns, preserving order among ties.
Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
and [atomic file output](#atomic-file-output).

```sh
simple-csv-sort [options] [FILE]
printf 'name,score\nAda,10\nGrace,2\n' | simple-csv-sort --columns score
```

| Option                | Value/default | Description                                       |
| --------------------- | ------------- | ------------------------------------------------- |
| `-n`, `--names`       | `false`       | Print column numbers and names, then exit.        |
| `-c`, `--columns`     | Selectors     | Ordered sort keys.                                |
| `-r`, `--reverse`     | `false`       | Sort descending.                                  |
| `--descending`        | Selectors     | Sort only these of the sorted columns descending. |
| `-i`, `--ignore-case` | `false`       | Compare text without case differences.            |

#### `simple-csv-sql`

Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
[schema and manifest workflow](#schema-and-manifest-workflow), and [atomic file output](#atomic-file-output).

```sh
simple-csv-sql [options] [FILE ...]
printf 'name,score\nAda,10\nGrace,12\n' \
  | simple-csv-sql --query 'select name from stdin where score >= 11'
```

| Option                   | Value/default                                      | Description                                                        |
| ------------------------ | -------------------------------------------------- | ------------------------------------------------------------------ |
| `-i`, `--dialect`        | `sqlite`, `postgresql`, `mysql`, `mssql`, `oracle` | SQL generation dialect; excludes `--db`.                           |
| `--db`                   | Connection URI                                     | Execute against local/external database instead of printing DDL.   |
| `--engine-option`        | Repeatable `NAME VALUE`                            | Driver initialization option.                                      |
| `--query`                | Repeatable SQL or filename                         | Execute queries and emit final result.                             |
| `--query-file`           | File                                               | Execute queries from file and emit final result.                   |
| `--script`               | File                                               | Execute one complete local SQLite script.                          |
| `--result`               | Repeatable `NAME=PATH`                             | Export named table/view from `--script`.                           |
| `--execution-manifest`   | JSON file                                          | Required status/hash output for `--script`.                        |
| `--insert`               | `false`                                            | Insert CSV rows; requires `--db` or `--query`.                     |
| `--prefix`               | Repeatable expression                              | Add expression after `INSERT`, such as `OR IGNORE`.                |
| `--before-insert`        | SQL                                                | Run statements before insert.                                      |
| `--after-insert`         | SQL                                                | Run statements after insert.                                       |
| `--sql-delimiter`        | `';'`                                              | Split query/before/after SQL text.                                 |
| `--tables`               | Comma-separated names                              | Override table names derived from files or `stdin`.                |
| `--no-constraints`       | `false`                                            | Generate DDL without length limits or null checks.                 |
| `--unique-constraint`    | Comma-separated columns                            | Add a `UNIQUE` constraint.                                         |
| `--integers`             | `false`                                            | Use integer columns for whole numbers, also with only `0` and `1`. |
| `--no-create`            | `false`                                            | Skip table creation during insert.                                 |
| `--create-if-not-exists` | `false`                                            | Keep existing table instead of failing creation.                   |
| `--overwrite`            | `false`                                            | Drop existing table before insert; excludes `--no-create`.         |
| `--db-schema`            | Name                                               | Database schema containing generated tables.                       |
| `--chunk-size`           | Integer                                            | Insert batch size; requires `--insert`.                            |
| `--min-col-len`          | `1`                                                | Minimum generated text-column length.                              |
| `--col-len-multiplier`   | `1`                                                | Multiply observed maximum text length.                             |

`--text-columns` and `--integers` cannot be combined with schema or manifest options; set the types in the schema.

`--before-insert`, `--after-insert`, `--no-create`, `--create-if-not-exists`, and `--overwrite`
require `--insert`.

For optional database drivers, see the [SQL API](#sql-subpath).

#### `simple-csv-stack`

Shared options: [CSV input and display](#csv-input-and-display),
[schema and manifest workflow](#schema-and-manifest-workflow), and [atomic file output](#atomic-file-output).

```sh
simple-csv-stack [options] [FILE ...]
simple-csv-stack january.csv february.csv --groups jan,feb --group-name month
```

| Option               | Value/default          | Description                                                   |
| -------------------- | ---------------------- | ------------------------------------------------------------- |
| `-g`, `--groups`     | Comma-separated values | Add one grouping value per input.                             |
| `-n`, `--group-name` | `'group'`              | Name grouping column; used with `--groups`.                   |
| `--filenames`        | `false`                | Use input filenames as grouping values; overrides `--groups`. |

Manifest mode excludes positional files, `--groups`, `--group-name`, and `--filenames`.

#### `simple-csv-stat`

Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference),
and [atomic file output](#atomic-file-output).

```sh
simple-csv-stat [options] [FILE]
printf 'name,score\nAda,10\nGrace,12\n' | simple-csv-stat --columns score --mean
```

| Option                          | Value/default | Description                                       |
| ------------------------------- | ------------- | ------------------------------------------------- |
| `--csv`                         | `false`       | Emit CSV instead of plain text.                   |
| `--json`                        | `false`       | Emit JSON instead of plain text.                  |
| `-i`, `--indent`                | Integer       | JSON indentation spaces.                          |
| `-n`, `--names`                 | `false`       | Print column numbers and names, then exit.        |
| `-c`, `--columns`               | Selectors     | Analyze selected columns.                         |
| `--type`                        | `false`       | Emit inferred data type only.                     |
| `--nulls`                       | `false`       | Emit whether each column contains nulls.          |
| `--non-nulls`                   | `false`       | Emit non-null counts.                             |
| `--unique`                      | `false`       | Emit unique-value counts.                         |
| `--min`                         | `false`       | Emit minimum values.                              |
| `--max`                         | `false`       | Emit maximum values.                              |
| `--sum`                         | `false`       | Emit sums.                                        |
| `--mean`                        | `false`       | Emit means.                                       |
| `--median`                      | `false`       | Emit medians.                                     |
| `--stdev`                       | `false`       | Emit standard deviations.                         |
| `--len`                         | `false`       | Emit maximum value lengths.                       |
| `--max-precision`               | `false`       | Emit maximum decimal-place counts.                |
| `--freq`                        | `false`       | Emit frequent values.                             |
| `--freq-count`                  | `5`           | Maximum frequent values shown; `0` also uses `5`. |
| `--count`                       | `false`       | Emit total row count.                             |
| `--decimal-format`              | `'%.3f'`      | Numeric output format.                            |
| `-G`, `--no-grouping-separator` | `false`       | Disable locale grouping separators.               |

Use metric flags for selected statistics; omit them for the full summary.

#### `simple-csv-in2csv`

Shared options: [CSV input and display](#csv-input-and-display), [type inference](#type-inference) for CSV input,
and [atomic file output](#atomic-file-output).

```sh
simple-csv-in2csv [options] [FILE]
simple-csv-in2csv customers.xlsx --sheet Customers
```

| Option               | Value/default        | Description                                                                  |
| -------------------- | -------------------- | ---------------------------------------------------------------------------- |
| `-f`, `--format`     | Inferred             | `csv`, `dbf`, `fixed`, `geojson`, `json`, `ndjson`, `ods`, `xls`, or `xlsx`. |
| `-s`, `--schema`     | CSV file             | Fixed-width `column,start,length` schema.                                    |
| `-k`, `--key`        | String               | Top-level JSON key containing records.                                       |
| `-n`, `--names`      | `false`              | Print workbook sheet names, then exit.                                       |
| `--sheet`            | Name                 | Convert one workbook sheet.                                                  |
| `--write-sheets`     | Names/indexes or `-` | Write comma-separated sheets to files; `-` means all.                        |
| `--use-sheet-names`  | `false`              | Name written files from workbook sheet names.                                |
| `--reset-dimensions` | `false`              | Recalculate XLSX worksheet dimensions.                                       |
| `--encoding-xls`     | Encoding             | Override legacy XLS codepage.                                                |

Flags for other formats are ignored or rejected.
DBF requires a filename to locate any memo sidecars.

#### `simple-csv-sql2csv`

Export a database query as CSV; this command does not parse CSV input.
Shared options: `--help`, `--version`, `--verbose`, `--linenumbers`, `--encoding`, `--no-header-row`,
and [atomic file output](#atomic-file-output).

```sh
simple-csv-sql2csv [options] [QUERY_FILE]
simple-csv-sql2csv --db sqlite:///app.db --query 'select * from users'
```

| Option                  | Value/default           | Description                           |
| ----------------------- | ----------------------- | ------------------------------------- |
| `--db`                  | `'sqlite://'`           | Database connection URI.              |
| `--engine-option`       | Repeatable `NAME VALUE` | Driver initialization option.         |
| `--execution-option`    | Repeatable `NAME VALUE` | Query execution option.               |
| `--query`               | SQL                     | Query text; overrides file and stdin. |
| `-e`, `--encoding`      | `'utf-8'`               | Decode query file.                    |
| `-H`, `--no-header-row` | `false`                 | Omit result column names.             |

Without `--query` or `QUERY_FILE`, the command reads query text from stdin.
Query files default to `utf-8`; this path does not use `SIMPLE_CSV_TOOLS_ENCODING`.

## Schemas and SQL workflows

### Explicit input schema and invalid records

For a stack or SQL schema workflow, save this input as `lines.csv`:

```csv
invoice_id,issued_on,amount,quantity
001,20260901,0.10,1.00000
002,20260902,0.20,2.00000
```

Save the schema as `lines.schema.json`:

```json
{
  "invoice_id": { "type": "text", "required": true },
  "issued_on": { "type": "date", "format": "yyyyMMdd" },
  "amount": { "type": "decimal", "scale": 2 },
  "quantity": { "type": "decimal", "scale": 5 }
}
```

```sh
simple-csv-sql lines.csv --schema lines.schema.json \
  --query 'SELECT invoice_id, amount FROM lines'
```

```csv
invoice_id,amount
001,0.10
002,0.20
```

Unlisted columns default to `text`; use `--infer-schema` to infer their types or `--strict-schema`
to reject them. These flags conflict.

Supported types are `text`, signed 64-bit `integer`, legacy IEEE-754 `number`, `boolean`, `date`,
timezone-free `datetime`, and exact `decimal`.
Date formats use `yyyy`, `MM`, and `dd`; datetime adds `HH`, `mm`, and `ss`.

Optional schema-only columns become empty cells in CSV and `NULL` in SQLite.
Required columns are checked after manifest metadata is added; metadata/source name collisions fail.

Collect rejects separately:

```sh
simple-csv-stack lines.csv \
  --schema lines.schema.json \
  --on-invalid collect \
  --rejects rejected.jsonl \
  --output accepted.csv
```

Each JSONL object records one rejected logical record: source, physical line, logical values,
metadata, and all column issues.
Every schema run reports `records: read=N accepted=N rejected=N` on stderr.

A successful run with rejections exits `3`; `--allow-invalid` changes only that status to `0`.
Technical and SQL failures exit `1` without publishing staged primary results.

JSON Schema: `schema/input-schema.schema.json`.

### Exact decimal

Schema decimals accept outer whitespace, one sign, Unicode decimal digits, valid locale separators,
and an optional decimal exponent.
They reject internal whitespace, currency, percent, underscores, `NaN`, and infinity.

Without `--locale`, the decimal separator is `.` and the grouping separator is `,`.
With a locale, `Intl.NumberFormat` supplies separators and grouping rules; grouping is validated.

Schema scale is `0..38`; values are padded to that scale, never silently rounded.
Values may contain at most `38 - scale` integer digits.

Default null tokens are empty, `na`, `n/a`, `none`, `null`, and `.`.
`--blanks` makes empty decimal input invalid; `--null-value` takes precedence and still works with `--blanks`.

Local SQLite stores schema decimals as canonical `TEXT` and provides these functions:

```sql
SELECT DECIMAL_SUM(amount), DECIMAL_ROUND(DECIMAL_SUM(amount), 2) FROM lines;
```

Calculate an exact total from the example:

```sh
simple-csv-sql lines.csv --schema lines.schema.json \
  --query 'SELECT DECIMAL_SUM(amount) AS total FROM lines'
```

```csv
total
0.30
```

`DECIMAL_SUM` aligns actual scales and uses an unbounded BigInt accumulator.
`DECIMAL_ROUND` rounds half away from zero.

Both accept exact SQLite `TEXT` or `INTEGER` and reject `REAL`.
The no-IEEE-754 guarantee covers stack and local SQLite.

Generated external DDL uses `DECIMAL(38, scale)`.
PostgreSQL, MySQL, MSSQL, and Oracle result drivers are not precision-certified in this release.

### Input manifests

Load ordered sources and metadata into stack or SQL with a UTF-8 CSV manifest:

```csv
line_file,source_key,month,fee_type,one_off
lines.csv,invoice_export,2026-09,usage,false
```

Save this manifest as `sources.csv` beside `lines.csv`, then run:

```sh
simple-csv-stack \
  --inputs sources.csv \
  --path-column line_file \
  --metadata source_key,month,fee_type,one_off \
  --schema lines.schema.json \
  --output stacked-lines.csv
```

Relative paths resolve from the manifest directory; source and record order follow the manifest.
Paths must be nonempty, name regular files, and cannot be `-`.

Column order is metadata, the union of source headers, then optional schema-only columns.
SQL loads one table named `lines`; a single `--tables NAME` overrides it.

Manifest mode excludes positional files; stack also excludes `-g`, `--filenames`, and `--group-name`.

### One-load SQL scripts and multiple results

Reuse the preceding schema and manifest; save these views as `report.sql`:

```sql
CREATE VIEW details AS
  SELECT source_key, invoice_id, amount, quantity FROM lines;

CREATE VIEW summary AS
  SELECT month, DECIMAL_SUM(amount) AS total FROM lines GROUP BY month;

CREATE VIEW audit AS
  SELECT source_key, COUNT(*) AS records FROM lines GROUP BY source_key;
```

Load the inputs once and export all three views:

```sh
simple-csv-sql \
  --inputs sources.csv \
  --path-column line_file \
  --metadata source_key,month,fee_type,one_off \
  --schema lines.schema.json \
  --script report.sql \
  --result details=details.csv \
  --result summary=invoice-summary.csv \
  --result audit=source-audit.csv \
  --execution-manifest report-run.json
```

`--script` runs the complete script in one private disk-backed SQLite database without splitting
on semicolons. It exports named tables or views through iterator-backed CSV writers.

Imports use row transactions: explicit-schema input takes one pass, while `--infer-schema` takes
separate typing and loading passes. Stdin is spooled to a private file for repeatable reads without RAM buffering.

Local `--query-file` queries and local `--query` runs with schema or manifest flags use the same
disk-backed streaming importer and iterator exporter.
Queries without workflow flags retain their buffered path.

Script mode requires at least one `--result` and an `--execution-manifest`.
It excludes `--query`, `--query-file`, external databases, and `--output`; at most one result may use `PATH=-`.

All result files are staged first; publication is atomic per file, not as a set.
After a rename/link failure, earlier files stay published, the failed result is `publish_failed`,
later results are `not_published`, and remaining temporary files are removed.

The execution manifest records operation status, counters, byte sizes, SHA-256 hashes, per-result status,
and errors. If publication of the manifest fails, its JSON is copied to stderr.

## Behavior and limits

Use the documented library and CLI contracts when building a pipeline.
The limits below apply even when a command accepts the input successfully.

### CSV input and output

| Area                | Behavior                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parsing             | Some malformed quotes are accepted, including an unterminated final quote. Use schemas to validate values and `simple-csv-clean` to check row widths. |
| Column projection   | Missing cells are padded; cells beyond the selected columns are omitted.                                                                              |
| Regular expressions | Patterns use JavaScript `RegExp` syntax.                                                                                                              |
| Sorting             | `simple-csv-sort` is stable and buffers input. Its numeric ordering can preserve distinctions that JSON output or statistics later round.             |
| Joins               | Duplicate keys expand matching rows. Both input tables are buffered.                                                                                  |
| Stacking            | The CLI aligns columns by header name. The library requires matching headers unless `mode: 'union'` is selected.                                      |
| Output failures     | An error can occur after stdout has received a header or earlier rows. Use `--output` to keep incomplete file results unpublished.                    |

A final bare CR is accepted on stdin; an interior bare CR in an unquoted field fails.
In quoted fields, CLI text input converts embedded CRLF to two LF characters on stdin and one LF in files.
`simple-csv-diff` uses one LF for both.

Public `parseCsv` preserves embedded line endings unless `normalizeLineEndings: true` is requested.

### Precision and validation boundaries

- `simple-csv-sort` compares numeric values exactly, including adjacent integers above `Number.MAX_SAFE_INTEGER`. The library's `sortRows` with `numeric: true` does the same.
- Typed CLI JSON rounds `9007199254740993` to `9007199254740992.0` and can round long decimals. Use `--integers` to keep every digit of whole numbers, or `-I` to write numbers as strings.
- JSON has no `NaN` or infinity, so typed JSON writes them as `null`.
- `--no-leading-zeroes` protects leading-zero identifiers but leaves other numeric inference enabled.
- Scalar statistics have numeric and formatting limits. Use schema `decimal` and local SQLite `DECIMAL_SUM` for exact decimal totals.
- CSV cleaning checks record shape and selected empty columns. Use explicit schemas when records must satisfy a typed contract.

### Formats and integrations

| Area             | Limit                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Spreadsheets     | XLS numeric cells retain decimal spelling; XLSX and ODS integers use integer spelling. All three formats buffer workbook data.             |
| Compressed files | Files ending in `.gz`, `.xz`, `.zst`, or `.zstd` are decompressed; `.bz2` is rejected. XZ and Zstandard buffer input.                      |
| JavaScript REPL  | `--typed` exposes plain table metadata and rows. Stdin is reserved for expressions.                                                        |
| External SQL     | PostgreSQL, MySQL, Microsoft SQL Server, and Oracle require optional drivers. Live server checks are separate from the standard test gate. |

Decompress compressed stdin before piping it into a CSV command.
See [large files](#large-files) for memory limits and [dependencies](#dependencies) for native codec requirements.

## Differences from csvkit

Output matches csvkit 2.2.0 unless the original is wrong or this package adds an option.

These results differ on purpose:

| Command or area             | csvkit 2.2.0                                                                                                | Here                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Delimiter detection         | May pick a letter, space, or colon                                                                          | Only `,`, `;`, tab, or `\|`; a warning when none fits |
| `join --outer`, three files | Later files match only the first file ([#1434](https://github.com/wireservice/csvkit/issues/1434))          | Later files match the first known key                 |
| `join --zero`               | Ignored for column numbers ([#1397](https://github.com/wireservice/csvkit/issues/1397))                     | Column numbers start at 0                             |
| `json --lat 2 --lon 3`      | Numbers count from 0, and from 1 with `--zero` ([#1403](https://github.com/wireservice/csvkit/issues/1403)) | Numbers count from 1, and from 0 with `--zero`        |
| `json --stream --indent`    | Breaks the one-object-per-line format ([#1420](https://github.com/wireservice/csvkit/issues/1420))          | Each object stays on one line                         |
| Numbers such as `1_000`     | `1000`                                                                                                      | Text                                                  |
| `NaN` and infinity in JSON  | Invalid JSON                                                                                                | `null`                                                |
| Warnings                    | Python warnings with source lines                                                                           | One plain sentence on stderr                          |
| Regular expressions         | Python syntax                                                                                               | JavaScript syntax                                     |

csvkit has no equivalent of `simple-csv-dedupe`, `simple-csv-diff`, `--text-columns`, `--integers`,
`--descending`, `--rename`, `--offset`, `--limit`, `--ignore-case` in `grep`, `--transpose`,
`--escape-formulas`, `--output`, ODS input, schemas, and SQL scripts. `simple-csv-js` replaces `csvpy`.

## Dependencies

An earlier clean macOS arm64 installation contained 60 production packages, including this package,
and about 17 MiB of file contents. This measurement predates the 2026-09-09 dependency update and
excludes consumer-test TypeScript and Node declarations; other platforms select different native binaries.

### Runtime

These versions come from the reviewed lockfile. npm consumers resolve the declared compatible ranges.

| Package            | Locked version | Role                                                            | License / installation                                                            |
| ------------------ | -------------- | --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `csv-parse`        | 7.0.2          | CSV parser and streaming fast path.                             | MIT; JavaScript.                                                                  |
| `csv-stringify`    | 6.8.3          | CSV serialization.                                              | MIT; JavaScript.                                                                  |
| `iconv-lite`       | 0.7.3          | Non-UTF-8 input decoding.                                       | MIT; JavaScript, `safer-buffer` dependency.                                       |
| `yargs`            | 18.1.0         | CLI argument parsing.                                           | MIT; includes argument/help/terminal-width utilities.                             |
| `@e965/xlsx`       | 0.20.3         | SheetJS legacy spreadsheet compatibility.                       | Apache-2.0; JavaScript, no runtime dependencies.                                  |
| `@napi-rs/lzma`    | 1.4.5          | XZ decompression.                                               | MIT; selects an optional prebuilt native package for the platform.                |
| `@mongodb-js/zstd` | 7.0.0          | Zstandard fallback when Node's built-in decoder is unavailable. | Apache-2.0; install script downloads a native prebuild or invokes a source build. |

The root CSV entrypoint avoids spreadsheet and SQL backends. CLI file handling loads XZ,
so unsupported platforms can affect startup even for plain CSV.

Keep native installation enabled on supported platforms. Offline consumers need cached artifacts,
including native prebuilds where applicable.

Zstandard tries Node's built-in decoder first; the conversion API retains the fallback.

XZ/Zstandard decompression and spreadsheet workbooks buffer data. Gzip uses Node's built-in zlib;
Bzip2 is recognized and rejected explicitly, as described in [the reference](#cli-reference).

### Optional SQL integrations

`pg`, `mysql2`, `mssql`, and `oracledb` are **optional peers** and development dependencies for
adapter tests. Basic CSV and local SQLite do not require them.

Install only the driver for a database you use. Oracle thick mode also needs Oracle client libraries.

Mocked adapter tests do not verify live server availability, server-specific behavior, or precision.

Local SQLite uses `node:sqlite`. Node 22.18 includes the aggregate API needed by `DECIMAL_SUM`
and may print Node's experimental SQLite warning.

### Development tooling

ESLint/typescript-eslint, import-x, and JSDoc check unsafe code, promises, import cycles/layers,
and documentation. Vitest runs tests and V8 coverage; tsdown builds JavaScript and declarations;
tsx runs source scripts.

Execa runs process-boundary checks. Are The Types Wrong checks packed ESM declarations.

See [Contributing](#development) for full and focused checks.

### Security and license evidence

On 2026-09-09, `npm audit --json` and `npm audit --omit=dev --omit=peer --json` both reported
**0 known vulnerabilities** for the reviewed lockfile. This dated registry result does not guarantee later versions.

`@mongodb-js/zstd` still depends on the deprecated `prebuild-install` package.
The warning does not prevent installation.

Third-party notices for help text, diagnostics, and fixtures are included in [LICENSE](./LICENSE).

## Development

Use Node.js 22.18.0 or newer and npm. `.nvmrc` pins Node 22.23.2 for development; CI also tests
the minimum supported runtime. With nvm installed, select the pinned version before installing dependencies:

```sh
nvm install
nvm use
npm ci
npm test
npm run lint
```

| Command                 | Purpose                                                           |
| ----------------------- | ----------------------------------------------------------------- |
| `npm run test:watch`    | Unit/integration tests while editing.                             |
| `npm test`              | Coverage, build, CLI end-to-end tests, and bounded-memory checks. |
| `npm run lint`          | Prettier, strict TypeScript, and ESLint.                          |
| `npm run check-exports` | Build and verify the installed package and exports.               |
| `npm run check`         | Full gate: lint, tests, then package verification.                |

After `npm ci`, local tests need no registry access. `check-exports` builds with `npm pack` and
installs the tarball into a temporary consumer without repository sources or optional SQL drivers.

Checks cover API operations, README recipes, TypeScript declarations, all 16 CLI binaries,
package contents, and the same tarball's exports with Are The Types Wrong.

Require 100% line coverage and 99% branch, function, and statement coverage. Typed promise and
import-boundary checks are enforced; behavioral lint tests verify representative rules.

Package checks need registry access; native codecs may download prebuilt binaries, as described
under [dependencies](#dependencies). Treat network failures as blocked checks, not passing tests.

For a focused test:

```sh
npx vitest run tests/unit/api-csv.test.ts
```

CI runs `npm run check` in one matrix: Linux with Node 22.18/24/26 and macOS/Windows with Node
22.18. The configuration alone does not prove a release passed on those platforms.

### Code boundaries

- `src/services`: CSV parsing, transforms, inference, schemas, and streaming.
- `src/adapters`: files, compression, spreadsheets, DBF, and SQL drivers.
- `src/cli/commands`: argument handling and orchestration; `src/bin` owns process entrypoints.
- `src/index.ts`, `src/convert.ts`, and `src/adapters/sql/index.ts`: public npm entrypoints.
- `src/types`, `src/constants`, and `src/helpers`: shared contracts and lower-level utilities.

Keep private types near their implementation when clearer; use direct leaf imports to avoid
facade cycles. Library operations accept data and options; the CLI owns process arguments,
stdin/stdout, exit codes, and file publication.

Preserve public exports, command names, schema/manifest behavior, and cleanup guarantees.

Add a failing regression test before fixing a behavior bug. Prefer real input/output assertions
and fixtures over mocks or tests that match source code text.

Comments explain contracts, limits, and non-obvious choices; TypeScript describes parameter types.

### Examples and regression checks

```sh
npm run examples
npm run snapshots
```

Package smoke checks execute and type-check every TypeScript recipe against the installed tarball,
including file streaming, workbook conversion, and local SQLite. The external SQL function is
compiled but never called or connected to a server.

`src/examples` covers contributor internals; its command handlers and import aliases are not npm APIs.

The 1,667 snapshot cases preserve invocations, stdin, stdout, stderr, and exit codes.
They protect prior behavior. `__snapshots__/cli-baseline-allowlist.json` names each output that changed on
purpose since 1.0 and the reason.

Do not regenerate snapshots to hide failures. Use `npm run snapshots -- --generate` only for
explicit, reviewed behavior changes.

Optional reference checks require `csvcut 2.2.0` and matching companion commands, including `csvpy`.
They use an existing installation and compare results without changing fixtures or snapshot baselines.

```sh
npm run build
python3 scripts/verify-parity.py \
  --reference-bin /path/to/reference/bin \
  --report /tmp/simple-csv-reference-report.json
```

Use `--node /path/to/node` to select a supported Node executable and `--bin-dir` to test an installed package.
The report preserves exact inputs, outputs, exit codes, and any expected differences; unexpected differences fail the check.

Python is unnecessary for package users and the standard quality gate.

## Release

Update the version in `package.json` and `package-lock.json`, then run `npm run check`.
When ready to publish, run:

```sh
npm publish
```

Keep lifecycle scripts enabled. `prepublishOnly` runs the full gate before publishing and stops
on failure; `npm ci` does not trigger it.

`npm pack` runs build-only `prepack`, without tests or publication. Tarball verification therefore
does not recurse into the full gate.

Tests and package checks each build fresh output.
Publishing runs `prepack` again after the full gate.

The verification tarball is temporary; review and publish from the same unchanged checkout.

Review the packed artifact, README examples, public declaration changes, third-party notices,
and documented limits. Record exact commands, runtime versions, results, and blocked
platforms/integrations; never label an unavailable check as passed.

## Changes in 1.1.0

New:

- Commands `simple-csv-dedupe` and `simple-csv-diff`.
- Options `--text-columns`, `--integers` (`json`, `sql`), `--descending` (`sort`), `--rename`, `--offset`, `--limit` (`cut`), `--ignore-case` (`grep`), `--transpose`, and `--escape-formulas` (`format`).
- OpenDocument (ODS) input, UTF-16 detection from the byte order mark, quoted column names, and hints for mistyped options and wrong delimiters.
- Library: object streams, `strict`, `cast`, `trim`, `skipEmptyRows`, `delimiter: 'auto'`, `mapHeader`, `duplicateHeaders`, `escapeFormulas`, `dedupeRows`, `diffCsvTables`, `renameColumns`, `transposeTable`, `readOdsWorkbook`, and sorting by several columns.
- An [agent skill](#for-ai-agents).

Results that change:

- Delimiter detection no longer picks a space or a colon. Pass `-d` for such files.
- A third file in `simple-csv-join --outer` now matches rows that only the second file has.
- `simple-csv-json` writes `NaN` and infinity as `null`, and ignores `--indent` with `--stream`.
- GeoJSON numbers are numbers, not strings, and properties equal to `0` or `false` are written. So are points at 0, 0.
- `--lat`, `--lon`, `--type`, and `-k` of `simple-csv-json` count columns from 1, like other options. Pass `--zero` to count from 0.
- `simple-csv-json -H -I --stream -y 0` names the keys `a`, `b`, `c` and writes the first row as data.
- `simple-csv-grep -l -H` matches the column that `-c` names. Version 1.0 counted the line numbers as a column.
- `simple-csv-format -E -l` numbers the data rows from 1.
- With `-K`, delimiter detection on stdin starts after the skipped lines, as it does for files.
- `1_000` is text, not the number 1000.
- Warnings are one plain sentence on stderr. Warnings about old XLS files no longer go to stdout.
- Oracle tables use `NUMBER(19)` for whole numbers, because Oracle has no `BIGINT`.
- `sortRows` with `numeric: true` compares exact values and puts empty cells last.
- `stringifyCsv` keeps `\r` inside a cell. Version 1.0 changed it to `\n`.
- `summarizeCsv` calls a column with `1` and `2.5` `number`, not `text`, and gives no mean for text such as `0x10`.
- `parseCsvObjects` errors name the line in the file instead of the row.
- `readXlsWorkbook` returns diagnostics in `warnings`. `tableWarnings` has the same text, and `namesWarnings` is empty; both are deprecated.

Fixed:

- `--null-value=NA file.csv` no longer takes the file name as another value, and `--null-value -999` accepts a negative number.
- `simple-csv-sql --query-file` works with date columns, and `--insert` keeps text values.
- An option given twice, such as `-c id -c name`, uses the last value instead of failing with an internal error.
- More than twenty smaller errors, most of them shared with csvkit; see [Differences from csvkit](#differences-from-csvkit).

## Related projects

- [simple-ascii-chart](https://simple-ascii-chart.gtktsc.com): ASCII charts for the terminal in JavaScript and TypeScript.
- [run-chart](https://run-chart.gtktsc.com): measures the CPU and memory of a command and prints terminal charts.
- [More projects by the author](https://gtktsc.com/en/projects).

## License

MIT. See [LICENSE](./LICENSE) for the package license and third-party notices.

Runtime packages are external to the JavaScript bundle and retain their own licenses.
See [the dependency inventory](#dependencies) for licenses, roles, and native requirements.
