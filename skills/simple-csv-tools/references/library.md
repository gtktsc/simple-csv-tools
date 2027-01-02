# Library

```bash
npm install simple-csv-tools
```

ESM only, types included, Node.js 22.18 or later. Cells are strings, so `007` and `NA` stay as they are. Values get types only with `cast`.

| Need                                      | Function                                                                                                                     |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Objects from CSV text, and back           | `parseCsvObjects`, `stringifyCsvObjects`                                                                                     |
| Arrays from CSV text, and back            | `parseCsv`, `stringifyCsv`                                                                                                   |
| A large file, row by row                  | `parseCsvObjectStream`, `parseCsvStream`, `stringifyCsvObjectStream`, `stringifyCsvStream`                                   |
| Change a table of `{ headers, rows }`     | `selectColumns`, `renameColumns`, `filterRows`, `sortRows`, `cleanRows`, `joinCsvTables`, `stackCsvTables`, `transposeTable` |
| Duplicates and differences                | `dedupeRows`, `diffCsvTables`                                                                                                |
| Statistics per column                     | `summarizeCsv`                                                                                                               |
| XLSX, XLS, ODS, DBF, GeoJSON, fixed width | `readXlsxWorkbook`, `readXlsWorkbook`, `readOdsWorkbook` and others from `simple-csv-tools/convert`                          |
| SQL on SQLite or another database         | `querySqlite`, `querySql`, `streamSql`, `executeSql` from `simple-csv-tools/sql`                                             |

## Parse and write objects

```ts
import { parseCsvObjects, stringifyCsvObjects } from 'simple-csv-tools';

const orders = parseCsvObjects('id;qty;note\n007;2;NA\n', { delimiter: 'auto', trim: true });
console.log(orders);

const typed = parseCsvObjects('id,qty\n007,2\n', {
  cast: (value, { header }) => (header === 'qty' ? Number(value) : value),
});
console.log(typed);

process.stdout.write(stringifyCsvObjects(orders, { headers: ['qty', 'id'] }));
```

```text
[ { id: '007', qty: '2', note: 'NA' } ]
[ { id: '007', qty: 2 } ]
qty,id
2,007
```

- `delimiter: 'auto'` detects `,`, `;`, tab and `|`. Without it the delimiter is a comma.
- `strict: true` throws on open quotes and on rows of a different width. Use it for files from users.
- A repeated header name keeps only its last value. Pass `duplicateHeaders: 'rename'` for `name`, `name_2`, or `'error'` to reject the file.
- `escapeFormulas: true` in the write functions protects people who open the file in a spreadsheet.

## Stream a large file

```ts
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { parseCsvObjectStream, stringifyCsvObjectStream } from 'simple-csv-tools';

await writeFile('orders.csv', 'id,country\n007,NA\n012,PL\n');

async function* polishOrders() {
  for await (const order of parseCsvObjectStream(createReadStream('orders.csv'))) {
    if (order.country === 'PL') yield order;
  }
}
await pipeline(stringifyCsvObjectStream(polishOrders()), createWriteStream('polish.csv'));
console.log(await readFile('polish.csv', 'utf8'));
```

```text
id,country
012,PL

```

## Work with tables

Table functions return new tables. Columns are names or positions from 0.

```ts
import { dedupeRows, diffCsvTables, parseCsv, sortRows, stringifyCsv } from 'simple-csv-tools';

const table = (text: string) => {
  const [headers = [], ...rows] = parseCsv(text);
  return { headers, rows };
};
const before = table('id,qty\n2,5\n10,1\n10,1\n');
const unique = dedupeRows(before, { columns: ['id'], keep: 'last' });
const sorted = sortRows(unique, { column: 'id', numeric: true, direction: 'descending' });
process.stdout.write(stringifyCsv([sorted.headers, ...sorted.rows]));

const changes = diffCsvTables(unique, table('id,qty\n2,6\n10,1\n'), { key: 'id' });
console.log(changes.changed);
```

```text
id,qty
10,1
2,5
[ { key: [ '2' ], column: 'qty', before: '5', after: '6' } ]
```

## Handle errors

Invalid CSV throws `CsvParseError`; wrong options and unknown columns throw `CsvTypeError` or `CsvRangeError` with a stable `code`.
