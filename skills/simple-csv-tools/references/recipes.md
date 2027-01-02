# Recipes

Each block runs on its own in an empty directory.

## Validate data before an import

Describe the columns in a JSON schema. Types are `text`, `integer`, `number`, `decimal`, `boolean`, `date` and `datetime`. Columns that the schema does not name stay text; `--strict-schema` rejects them.

```sh
printf 'sku,price,added\nA1,0.10,2026-09-01\nA2,0.20,2026-09-02\nA3,abc,2026-13-01\n' > prices.csv
cat > prices.schema.json <<'JSON'
{
  "sku": { "type": "text", "required": true },
  "price": { "type": "decimal", "scale": 2 },
  "added": { "type": "date", "format": "yyyy-MM-dd" }
}
JSON
simple-csv-stack prices.csv --schema prices.schema.json \
  --on-invalid collect --rejects rejected.jsonl --output valid.csv || echo "exit code $?"
cat valid.csv
simple-csv-in2csv -f ndjson --no-inference rejected.jsonl | simple-csv-cut -c source,line
```

```text
exit code 3
sku,price,added
A1,0.10,2026-09-01
A2,0.20,2026-09-02
source,line
prices.csv,4
```

Exit code 3 means that some records were rejected. The default `--on-invalid fail` stops at the first bad record with exit code 1. Each line of the rejects file names the source, the line, the values and the reason for each column.

## Add up money exactly

Typed SQL uses floating-point numbers. A schema with `decimal` columns and `DECIMAL_SUM` is exact.

```sh
printf 'sku,price\nA1,0.10\nA2,0.20\n' > prices.csv
echo '{ "price": { "type": "decimal", "scale": 2 } }' > prices.schema.json
simple-csv-sql prices.csv --schema prices.schema.json \
  --query 'SELECT DECIMAL_SUM(price) AS total FROM prices'
```

```text
total
0.30
```

## Query several files

Each file becomes a table named after the file. Use `--tables a,b` for other names.

```sh
printf 'id,name\n01,Ann\n02,Bob\n' > customers.csv
printf 'customer,total\n01,5\n01,7.5\n' > orders.csv
simple-csv-sql --text-columns id,customer --query '
  SELECT name, COUNT(total) AS orders, SUM(total) AS total
  FROM customers LEFT JOIN orders ON customer = id
  GROUP BY id ORDER BY id' customers.csv orders.csv
```

```text
name,orders,total
Ann,2,12.5
Bob,0,
```

## Compare two exports

Row order, column order and delimiters do not matter. Without `-c`, whole rows are compared and a changed row appears as one removed and one added row.

```sh
printf 'id,name,city\n1,Ann,Rome\n2,Bob,Paris\n' > before.csv
printf 'name;id;city\nAnn;1;Milan\nCid;3;Oslo\n' > after.csv
simple-csv-diff -c id --exit-code before.csv after.csv || echo "exit code $?"
```

```text
change,id,column,before,after
removed,2,name,Bob,
removed,2,city,Paris,
changed,1,city,Rome,Milan
added,3,name,,Cid
added,3,city,,Oslo
exit code 3
```

In CI, `--exit-code` makes the step fail when the files differ. Count the changes by type with `| simple-csv-stat -c change --freq`.

## Find duplicate keys

`simple-csv-dedupe` removes them. To see them first, count them:

```sh
printf 'id,name\n01,Ann\n02,Bob\n01,Anna\n' > people.csv
simple-csv-sql --text-columns id \
  --query 'SELECT id, COUNT(*) AS copies FROM people GROUP BY id HAVING COUNT(*) > 1' people.csv
simple-csv-dedupe -c id --keep last people.csv
```

```text
id,copies
01,2
id,name
02,Bob
01,Anna
```

## Convert spreadsheets

`simple-csv-in2csv` picks the format from the extension. Pass `-f` for stdin or an unusual name: `csv`, `dbf`, `fixed`, `geojson`, `json`, `ndjson`, `ods`, `xls` or `xlsx`.

```bash
simple-csv-in2csv --names report.xlsx
simple-csv-in2csv --no-inference --sheet Orders report.xlsx --output orders.csv
simple-csv-in2csv --no-inference --write-sheets - --use-sheet-names report.xlsx > first-sheet.csv
```

The last command writes `report_<sheet>.csv` next to the workbook for every sheet, and also prints the first sheet.

## Convert JSON

Nested objects become columns such as `address/city`. Use `--key` when the records are inside a property, and `-f ndjson` for one object per line.

```sh
echo '{"items":[{"id":"007","address":{"city":"Rome"}},{"id":"012"}]}' > data.json
simple-csv-in2csv --no-inference --key items data.json
```

```text
id,address/city
007,Rome
012,
```

## Write GeoJSON

```sh
printf 'id,city,lat,lon\n01,Rome,41.9,12.5\n' > places.csv
simple-csv-json --lat lat --lon lon --text-columns id --no-bbox places.csv
```

```text
{"type": "FeatureCollection", "features": [{"type": "Feature", "properties": {"id": "01", "city": "Rome"}, "geometry": {"type": "Point", "coordinates": [12.5, 41.9]}}]}
```

## Create and fill a database table

Without `--db` the command prints `CREATE TABLE` for `-i postgresql`, `mysql`, `mssql`, `oracle` or `sqlite`. With `--db` and `--insert` it creates the table and loads the rows.

```sh
printf 'id,qty\n007,1\n012,20\n' > items.csv
simple-csv-sql -i postgresql --text-columns id --integers items.csv
simple-csv-sql --db sqlite:///shop.db --insert --text-columns id --integers items.csv
simple-csv-sql2csv --db sqlite:///shop.db --query 'SELECT * FROM items WHERE qty > 1'
```

```text
CREATE TABLE items (
	id VARCHAR NOT NULL,
	qty BIGINT NOT NULL
);
id,qty
012,20
```

SQLite works without extra packages. Other databases need a driver in the project: `pg`, `mysql2`, `mssql` or `oracledb`. Keep passwords out of the command line; take the connection string from an environment variable. Ask the user before you use `--overwrite`, because it drops the existing table.

## Repair rows with a wrong width

```sh
printf 'id,name,city\n1,Ann\n2,Bob,Paris\n' > short.csv
simple-csv-clean --fill-short-rows --fillvalue unknown short.csv
```

```text
id,name,city
1,Ann,unknown
2,Bob,Paris
```

`--omit-error-rows` leaves the broken rows out. Check why rows are short before you fill them: an unquoted line break inside a cell looks the same, and `--join-short-rows` repairs it.
