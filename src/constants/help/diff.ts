/** Generated help text for simple-csv-diff. */
export const HELP_TEXT_DIFF: Readonly<Record<string, string>> = {
  'simple-csv-diff': `usage: simple-csv-diff [-h] [-d DELIMITER] [-t] [-q QUOTECHAR] [-u {0,1,2,3,4,5}] [-b]
              [-p ESCAPECHAR] [-z FIELD_SIZE_LIMIT] [-e ENCODING] [-S] [-H]
              [-K SKIP_LINES] [-v] [--add-bom] [--zero] [-V] [-y SNIFF_LIMIT]
              [-c COLUMNS] [--exit-code]
              FILE FILE

Compare two CSV files and write the differences as CSV. Row order and column
order do not matter. Cells are compared as text.

positional arguments:
  FILE                  The two CSV files to compare: BEFORE and AFTER. One of
                        them can be "-" for piped data via STDIN.

options:
  -h, --help            show this help message and exit
  -d, --delimiter DELIMITER
                        Delimiting character of the input CSV files.
  -t, --tabs            Specify that the input CSV files are delimited with
                        tabs. Overrides "-d".
  -q, --quotechar QUOTECHAR
                        Character used to quote strings in the input CSV file.
  -u, --quoting {0,1,2,3,4,5}
                        Quoting style used in the input CSV file: 0 quote
                        minimal, 1 quote all, 2 quote non-numeric, 3 quote
                        none.
  -b, --no-doublequote  Whether or not double quotes are doubled in the input
                        CSV file.
  -p, --escapechar ESCAPECHAR
                        Character used to escape the delimiter if --quoting 3
                        ("quote none") is specified and to escape the
                        QUOTECHAR if --no-doublequote is specified.
  -z, --maxfieldsize FIELD_SIZE_LIMIT
                        Maximum length of a single field in the input CSV
                        file.
  -e, --encoding ENCODING
                        Specify the encoding of the input CSV files.
  -S, --skipinitialspace
                        Ignore whitespace immediately following the delimiter.
  -H, --no-header-row   Specify that the input CSV files have no header row.
                        Will create default headers (a,b,c,...).
  -K, --skip-lines SKIP_LINES
                        Specify the number of initial lines to skip before the
                        header row (e.g. comments, copyright notices, empty
                        rows).
  -v, --verbose         Print detailed tracebacks when errors occur.
  --add-bom             Add the UTF-8 byte-order mark (BOM) to the output, for
                        Excel compatibility
  --zero                When interpreting or displaying column numbers, use
                        zero-based numbering instead of the default 1-based
                        numbering.
  -V, --version         Display version information and exit.
  -y, --snifflimit SNIFF_LIMIT
                        Limit CSV dialect sniffing to the specified number of
                        bytes. Specify "0" to disable sniffing entirely, or
                        "-1" to sniff the entire file.
  -c, --columns COLUMNS
                        A comma-separated list of column indices, names or
                        ranges that identify a row in both files. Without it,
                        whole rows are compared.
  --exit-code           Exit with status 3 when the files differ.
`,
};
