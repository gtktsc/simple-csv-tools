---
name: simple-csv-tools
description: Read, check, filter, join, compare, convert and query CSV and TSV files with the simple-csv-* commands or the simple-csv-tools library for Node.js. Use when a task involves a CSV, TSV, Excel (XLS, XLSX), LibreOffice (ODS), DBF, fixed-width, JSON, NDJSON or GeoJSON file, such as inspecting an unknown data file, selecting or renaming columns, finding or removing duplicate rows, joining files by a key, comparing two exports, converting a spreadsheet to CSV or JSON, running SQL on CSV files, generating a CREATE TABLE statement, or validating data before an import. Keeps IDs such as 007 and codes such as NA unchanged when used as described here. No Python needed.
license: MIT
compatibility: Node.js 22.18 or later. Network access is needed only to install the npm package or to reach an external database.
---

# simple-csv-tools

Sixteen commands that read CSV from a file or stdin and write CSV, JSON or a table to stdout. Use them instead of `awk`, `cut` or a one-off script: they handle quotes, line breaks inside cells, BOMs and other delimiters.

## Set up

```bash
simple-csv-cut --version || npx -y -p simple-csv-tools simple-csv-cut --version
```

The options below need version 1.1.0 or later. If the first command is missing or older, put `npx -y -p simple-csv-tools` before every command. In a project that already depends on the package, `npx simple-csv-cut` is enough. To process CSV inside an application, use the [library](references/library.md).

## Look before you change anything

Never print a whole unknown file. Check the columns, a few rows and the statistics first.

```sh
printf 'id,country,qty,price\n007,NA,1,2.50\n012,PL,0,10\n012,PL,0,10\n' > orders.csv
simple-csv-cut --names orders.csv
simple-csv-look --no-inference --blanks --max-rows 2 --max-column-width 40 orders.csv
simple-csv-clean --length-mismatch orders.csv > checked.csv
```

```text
  1: id
  2: country
  3: qty
  4: price
| id  | country | qty | price |
| --- | ------- | --- | ----- |
| 007 | NA      | 1   | 2.50  |
| 012 | PL      | 0   | 10    |
```

`simple-csv-clean` exits with 1 and describes the rows on stderr when their width is wrong. `simple-csv-stat FILE` prints types, ranges, empty cells and frequent values; add `--json` to read them in a program.

## Keep values unchanged

These commands guess types and accept the options below: `look`, `stat`, `sort`, `join`, `json`, `sql`, and `in2csv` for CSV, JSON and spreadsheets. By default `007` becomes `7`, `NA`, `N/A`, `none` and `null` become empty, and a column with only `0` and `1` becomes true/false. This is the most common way to damage data.

| You want                                  | Use                                                            |
| ----------------------------------------- | -------------------------------------------------------------- |
| Every cell as in the file                 | `--no-inference --blanks`; one without the other is not enough |
| Numbers as numbers, but codes as text     | `--text-columns id,country`                                    |
| Whole numbers as `1`, not `1.0` or `true` | `--integers` with `json` and `sql`                             |

```sh
simple-csv-json --text-columns id,country --integers orders.csv
```

```text
[{"id": "007", "country": "NA", "qty": 1, "price": 2.5}, {"id": "012", "country": "PL", "qty": 0, "price": 10}, {"id": "012", "country": "PL", "qty": 0, "price": 10}]
```

`cut`, `grep`, `stack`, `format`, `clean`, `dedupe` and `diff` compare and write cells as text, so they have no such options.

## Choose a command

| Task                                       | Command                                                                    |
| ------------------------------------------ | -------------------------------------------------------------------------- |
| Select, reorder or rename columns          | `simple-csv-cut -c id,qty --rename qty=quantity`                           |
| Take a page of rows                        | `simple-csv-cut --offset 1000 --limit 50`                                  |
| Filter by text or pattern                  | `simple-csv-grep -c country -r '^PL$'`, `-m` for a substring, `-i` inverts |
| Sort                                       | `simple-csv-sort --text-columns id -c country,qty --descending qty`        |
| Remove duplicate rows                      | `simple-csv-dedupe -c id --keep last`                                      |
| Join by key                                | `simple-csv-join --no-inference --blanks -c id --left a.csv b.csv`         |
| Append files                               | `simple-csv-stack --filenames jan.csv feb.csv`                             |
| Compare two versions                       | `simple-csv-diff -c id before.csv after.csv`                               |
| Filter with conditions, group, aggregate   | `simple-csv-sql --query 'SELECT ...'`                                      |
| Spreadsheet, JSON, DBF, fixed width to CSV | `simple-csv-in2csv FILE`, `--names` lists the sheets                       |
| CSV to JSON or NDJSON                      | `simple-csv-json`, `--stream` for NDJSON                                   |
| Change delimiter, quotes or line endings   | `simple-csv-format -D ';'`                                                 |
| Database query to CSV                      | `simple-csv-sql2csv --db sqlite:///app.db --query 'SELECT ...'`            |

Every command has `--help`. Columns are names, numbers from 1, or ranges such as `1,id,3-5`. Put a name with a comma in double quotes: `-c '"Last, First",id'`.

Output is always comma-separated, whatever the input delimiter was; only `format` changes that. So after `simple-csv-cut -d ';' ...` the next command in the pipe needs no `-d`.

Use SQL when a filter compares numbers or dates, because `grep` only matches text. The table name is the file name without the extension, or `stdin`. Several files become several tables, and each may use its own delimiter.

```sh
simple-csv-sql --text-columns id,country --integers \
  --query 'SELECT country, COUNT(*) AS orders, SUM(qty * price) AS total FROM orders GROUP BY country' orders.csv
```

```text
country,orders,total
NA,1,2.5
PL,2,0
```

## Write results safely

- Use `--output result.csv` instead of `> result.csv` for files you keep. It writes the file only after success and refuses to replace an existing one without `--force`.
- In a pipe, a failed first command can still leave an empty but valid result. Run `set -o pipefail` first and read stderr.
- Never redirect to the input file: the shell empties it before the command reads it.
- `cut`, `grep`, `stack`, `format`, `clean`, `dedupe` and `json --stream --no-inference -y 0` read row by row, so large files are fine. `sort`, `join`, `look`, `stat`, `diff` and spreadsheets load everything.
- For a CSV that people will open in Excel, run `simple-csv-format --escape-formulas --add-bom`, so cells that start with `=` or `@` are not executed and letters such as `ł` display correctly.

| Exit code | Meaning                                                                    |
| --------- | -------------------------------------------------------------------------- |
| 0         | Success                                                                    |
| 1         | The data or the operation failed; for `clean`, problems were found         |
| 2         | Wrong options; the message suggests the closest option                     |
| 3         | Records broke a `--schema`, or `simple-csv-diff --exit-code` found changes |

## Avoid these mistakes

- `-m PL` in `grep` also matches `PLN`. Anchor a pattern to match the whole cell: `-r '^PL$'`. `-i` inverts the match; use `--ignore-case` for letter case.
- Without `-c`, `join` pairs rows by position. Always pass the key.
- Joins repeat a row for every match. Check that the key is unique: `simple-csv-dedupe -c id FILE` must keep all rows.
- An error that lists one long column name, such as `'id;name;city'`, means the delimiter is wrong, not the name.
- The delimiter is detected among `,`, `;`, tab and `|` only by `look`, `stat`, `sort`, `join`, `json`, `sql`, `diff` and `in2csv`. For the others pass `-d ';'` or `-t`.
- SQL calculates with floating-point numbers. For money, use a schema with `decimal` columns; see the recipes.

For validation with a schema, exact sums, comparing files in CI, spreadsheets with many sheets, GeoJSON and loading a database, read [references/recipes.md](references/recipes.md). For the TypeScript API, read [references/library.md](references/library.md).
