#!/usr/bin/env python3
"""Compare built CLI output against pinned reference commands."""

import argparse
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import sys
from decimal import Decimal

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures" / "parity"


def case(name, command, args, *, stdin=None, mode="exact", exit_code=0):
    return dict(name=name, command=command, args=args, stdin=stdin, mode=mode, exit_code=exit_code)


CASES = [
    case("cut-select", "csvcut", ["-c", "name,1,3-4", "people.csv"]),
    case("cut-exclude", "csvcut", ["-C", "score,missing", "people.csv"]),
    case("cut-names", "csvcut", ["-n", "people.csv"]),
    case("cut-zero-lines", "csvcut", ["--zero", "-c", "0,1", "-l", "people.csv"]),
    case("cut-stdin", "csvcut", ["-c", "name", "-"], stdin="people.csv"),
    case("cut-implicit-stdin", "csvcut", ["-c", "name"], stdin="people.csv"),
    case("cut-empty-rows", "csvcut", ["-c", "score", "-x", "people.csv"]),
    case("cut-no-header", "csvcut", ["-H", "-c", "2", "no-header.csv"]),
    case("cut-ragged", "csvcut", ["-c", "3", "ragged.csv"]),
    case("cut-bom-crlf-multiline", "csvcut", ["-d", ";", "-c", "id,note,amount", "edge-crlf.csv"]),
    case("cut-tabs", "csvcut", ["-t", "tabs.tsv"]),
    case("cut-custom-quotes", "csvcut", ["-d", ";", "-q", "'", "-b", "-p", "\\", "quoted.csv"]),
    case("cut-no-quotes-escape", "csvcut", ["-u", "3", "-p", "\\", "escape.csv"]),
    case("cut-skip-space", "csvcut", ["-S", "space.csv"]),
    case("cut-skip-lines", "csvcut", ["-K", "2", "preamble.csv"]),
    case("cut-latin1", "csvcut", ["-e", "latin1", "latin1.csv"]),
    case("cut-mixed-newlines", "csvcut", ["mixed-newlines.csv"]),
    case("cut-unterminated-quote", "csvcut", ["malformed.csv"]),
    case("cut-field-limit", "csvcut", ["-z", "3", "people.csv"], exit_code=1),
    case("grep-match", "csvgrep", ["-c", "name", "-m", "Grace", "people.csv"]),
    case("grep-regex", "csvgrep", ["-c", "name", "-r", "^(Ada|Zoë)$", "people.csv"]),
    case("grep-invert", "csvgrep", ["-c", "city", "-m", "Warsaw", "-i", "people.csv"]),
    case("grep-any", "csvgrep", ["-c", "name,city", "-r", "^A", "-a", "people.csv"]),
    case("grep-file", "csvgrep", ["-c", "name", "-f", "matches.txt", "people.csv"]),
    case("grep-stdin", "csvgrep", ["-c", "name", "-m", "李", "-"], stdin="people.csv"),
    case("sort-numeric", "csvsort", ["-y", "0", "-c", "score", "people.csv"]),
    case("sort-reverse-stable", "csvsort", ["-y", "0", "-c", "score", "-r", "people.csv"]),
    case("sort-no-inference", "csvsort", ["-I", "-c", "id", "people.csv"]),
    case("sort-ignore-case", "csvsort", ["-I", "-i", "-c", "name", "people.csv"]),
    case("sort-exact-decimal", "csvsort", ["-y", "0", "--no-leading-zeroes", "-c", "value", "precision.csv"]),
    case("sort-explicit-date", "csvsort", ["-y", "0", "--date-format", "%d/%m/%Y", "-c", "day", "dates.csv"]),
    case("sort-locale", "csvsort", ["-y", "0", "-d", ";", "-L", "de_DE", "-c", "value", "locale.csv"]),
    case("sort-sniff", "csvsort", ["-I", "-y", "-1", "tabs.tsv"]),
    *[case("join-" + name, "csvjoin", ["-I", "-c", "id", *flags, "left.csv", "right.csv"])
      for name, flags in [("inner", []), ("left", ["--left"]), ("right", ["--right"]), ("outer", ["--outer"])]],
    case("join-sequential", "csvjoin", ["-I", "left.csv", "right.csv"]),
    case("stack-union", "csvstack", ["stack-a.csv", "stack-b.csv"]),
    case("stack-groups", "csvstack", ["-g", "a,b", "-n", "source", "stack-a.csv", "stack-b.csv"]),
    case("stack-stdin", "csvstack", ["stack-a.csv", "-"], stdin="stack-b.csv"),
    case("clean-valid", "csvclean", ["--length-mismatch", "people.csv"]),
    case("clean-ragged", "csvclean", ["--length-mismatch", "--omit-error-rows", "ragged.csv"], exit_code=1),
    case("clean-fill", "csvclean", ["--fill-short-rows", "--fillvalue", "missing", "short.csv"]),
    case("clean-join", "csvclean", ["--join-short-rows", "--separator", " / ", "short.csv"]),
    case("clean-header-space", "csvclean", ["--header-normalize-space", "header-space.csv"]),
    case("clean-empty-columns", "csvclean", ["--empty-columns", "empty-column.csv"], mode="command-names", exit_code=1),
    case("format-tabs", "csvformat", ["-T", "people.csv"]),
    case("format-quote-all", "csvformat", ["-U", "1", "people.csv"]),
    case("format-crlf", "csvformat", ["-M", "\r\n", "people.csv"]),
    case("format-bom", "csvformat", ["--add-bom", "people.csv"]),
    case("json-typed", "csvjson", ["-y", "0", "people.csv"], mode="json"),
    case("json-text-identifiers", "csvjson", ["-I", "people.csv"], mode="json"),
    case("json-keyed", "csvjson", ["-I", "--key", "id", "people.csv"], mode="json"),
    case("json-ndjson", "csvjson", ["-I", "--stream", "people.csv"], mode="ndjson"),
    case("json-numeric-rounding", "csvjson", ["-y", "0", "--no-leading-zeroes", "precision.csv"], mode="json"),
    case("json-default-nulls", "csvjson", ["-y", "0", "nulls.csv"], mode="json"),
    case("json-blanks", "csvjson", ["-y", "0", "--blanks", "nulls.csv"], mode="json"),
    case("json-null-token", "csvjson", ["-y", "0", "--null-value", "text", "nulls.csv"], mode="json"),
    case("json-geo", "csvjson", ["-I", "--lat", "lat", "--lon", "lon", "--key", "id", "geo.csv"], mode="json"),
    case("look-table", "csvlook", ["-I", "numeric.csv"]),
    case("look-limits", "csvlook", ["-I", "--max-rows", "2", "--max-columns", "2", "people.csv"]),
    case("stat-count", "csvstat", ["--count", "numeric.csv"]),
    *[case("stat-" + metric, "csvstat", ["-c", "value", "--" + metric, "numeric.csv"])
      for metric in ["sum", "mean", "median", "stdev", "min", "max", "unique", "nulls"]],
    case("stat-json", "csvstat", ["--json", "numeric.csv"], mode="json"),
    case("stat-csv", "csvstat", ["--csv", "numeric.csv"]),
    case("in-json", "in2csv", ["-f", "json", "records.json"]),
    case("in-json-key", "in2csv", ["-f", "json", "-k", "items", "records-keyed.json"]),
    case("in-ndjson", "in2csv", ["-f", "ndjson", "records.ndjson"]),
    case("in-geojson", "in2csv", ["-f", "geojson", "points.geojson"]),
    case("in-fixed", "in2csv", ["-f", "fixed", "-s", "fixed-schema.csv", "fixed.txt"]),
    case("in-xlsx", "in2csv", ["-I", "../simple.xlsx"]),
    case("in-xlsx-sheets", "in2csv", ["-n", "../simple.xlsx"]),
    case("in-xls", "in2csv", ["-I", "--sheet", "People", "people.xls"]),
    case("in-dbf", "in2csv", ["../simple.dbf"]),
    case("in-csv-text", "in2csv", ["-I", "people.csv"]),
    case("in-stream-tsv", "in2csv", ["-f", "csv", "-I", "-y", "0", "-t", "-"], stdin="tabs.tsv"),
    case("sql-query", "csvsql", ["--query", "SELECT name, value FROM numeric WHERE value >= 4 ORDER BY value DESC", "numeric.csv"]),
    case("sql-ddl-sqlite", "csvsql", ["-i", "sqlite", "numeric.csv"]),
    case("sql-insert-query", "csvsql", ["--db", "sqlite://", "--insert", "--query", "SELECT name FROM numeric ORDER BY value", "numeric.csv"]),
    case("sql-query-file", "csvsql", ["--query", "query.sql", "numeric.csv"]),
    case("sql-stdin", "csvsql", ["--query", "SELECT name FROM stdin WHERE value >= 4 ORDER BY value", "-"], stdin="numeric.csv"),
    case("sql2csv-query", "sql2csv", ["--query", "SELECT 'Zoë' AS name, 9007199254740993 AS id, NULL AS empty"]),
    case("sql2csv-no-header", "sql2csv", ["-H", "--query", "SELECT 42 AS answer"]),
    case("cut-invalid-column", "csvcut", ["-c", "missing", "people.csv"], mode="diagnostic", exit_code=1),
    case("cut-invalid-option", "csvcut", ["--not-a-real-option", "people.csv"], mode="diagnostic", exit_code=2),
    case("js-reader", "csvjs", ["people.csv"], mode="repl"),
    case("js-dict", "csvjs", ["--dict", "people.csv"], mode="repl"),
    *[case(f"stdin-{shape}-{command}", command, args,
           stdin=f"stdin-{shape}.csv",
           exit_code=1 if shape == "bare-mid-row" else 0,
           mode="partial-error" if shape == "bare-mid-row" and command != "csvcut" else "exact")
      for shape in ["terminal-cr", "header-terminal-cr", "mixed-lf-crlf", "bare-mid-row",
                    "quoted-bare-cr", "quoted-crlf", "empty-terminal-cr", "quoted-close-terminal-cr"]
      for command, args in [("csvcut", []), ("csvgrep", ["-c", "1", "-m", "1"]),
                            ("csvformat", []), ("in2csv", ["-f", "csv", "-I", "-y", "0"])]],
    *[case(f"encoding-{shape}-{command}", command,
           [*args, "-d", ",", *(["-e", "latin1"] if shape == "latin1" else [])],
           stdin=f"encoding-{shape}.csv" if shape != "latin1" else "latin1.csv",
           exit_code=1 if shape in ("invalid", "truncated") else 0,
           mode="ndjson" if command == "csvjson" and shape in ("unicode", "latin1") else "exact")
      for shape in ["invalid", "truncated", "unicode", "latin1"]
      for command, args in [("csvcut", ["-c", "1"]),
                            ("csvgrep", ["-c", "1", "-r", "."]),
                            ("csvformat", []), ("csvclean", ["--length-mismatch"]),
                            ("csvstack", []), ("csvjson", ["--stream", "-I", "-y", "0"]),
                            ("in2csv", ["-f", "csv", "-I", "-y", "0"])]],
]


def run(argv, stdin=None):
    result = subprocess.run(argv, input=stdin, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            cwd=FIXTURES, env={**os.environ, "LC_ALL": "C.UTF-8", "TZ": "UTC"}, timeout=30)
    return {"argv": argv, "exit_code": result.returncode,
            "stdout": result.stdout.decode("utf-8"), "stderr": result.stderr.decode("utf-8")}


def normalize(value, mode):
    # Decode numeric JSON tokens as Decimal: normalization must not hide precision loss.
    # Tagged tuples also prevent Python equality from treating JSON true as numeric 1.
    def number(token):
        return ("number", Decimal(token))

    if mode == "json":
        return json.loads(value, parse_float=number, parse_int=number)
    if mode == "ndjson":
        return [json.loads(line, parse_float=number, parse_int=number) for line in value.splitlines()]
    if mode == "command-names":
        return value.replace("simple-csv-cut", "csvcut")
    if mode == "diagnostic":
        # Usage includes local extension flags; compare its final actionable diagnostic.
        return value.splitlines()[-1].removeprefix("ColumnIdentifierError: ").replace("simple-csv-cut", "csvcut")
    if mode == "repl":
        match = re.search(r"PARITY:(.+)", value)
        return normalize(match.group(1), "json") if match else None
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference-bin", type=Path, required=True, help="Directory containing reference executables")
    parser.add_argument("--node", default="node")
    parser.add_argument("--bin-dir", type=Path, default=ROOT / "dist" / "bin")
    parser.add_argument("--report", type=Path, help="Write raw invocations, stdout, stderr and results as JSON")
    options = parser.parse_args()
    options.reference_bin = options.reference_bin.resolve()
    version = run([str(options.reference_bin / "csvcut"), "--version"])["stdout"].strip()
    if version != "csvcut 2.2.0":
        parser.error(f"Expected reference command version 'csvcut 2.2.0'; received {version!r}")
    results = []
    for item in CASES:
        data = (FIXTURES / item["stdin"]).read_bytes() if item["stdin"] else b""
        upstream_command = "csvpy" if item["mode"] == "repl" else item["command"]
        upstream_data = b'import json; print("PARITY:" + json.dumps(list(reader), ensure_ascii=False))\n' if item["mode"] == "repl" else data
        local_data = b'console.log("PARITY:" + JSON.stringify(Array.from(reader)))\n.exit\n' if item["mode"] == "repl" else data
        upstream = run([str(options.reference_bin / upstream_command), *item["args"]], upstream_data)
        local = run([options.node, str(options.bin_dir.resolve() / (item["command"] + ".js")), *item["args"]], local_data)
        if item["mode"] == "diagnostic":
            same_output = (not upstream["stdout"] and not local["stdout"] and bool(upstream["stderr"]) and bool(local["stderr"])
                           and normalize(upstream["stderr"], "diagnostic") == normalize(local["stderr"], "diagnostic"))
        elif item["mode"] == "repl":
            same_output = (normalize(local["stdout"], "repl") == normalize(upstream["stdout"], "repl")
                           and normalize(local["stdout"], "repl") is not None
                           and "loaded" in upstream["stderr"] and "loaded" in local["stderr"])
        elif item["mode"] == "partial-error":
            # Buffered failure paths omit Python's already-emitted header; never normalize data.
            same_output = (upstream["stdout"] == "a,b\n" and local["stdout"] == ""
                           and upstream["stderr"] == local["stderr"]
                           == "Error: new-line character seen in unquoted field - do you need to open the file with newline=''?\n")
        else:
            same_output = (normalize(local["stdout"], item["mode"]) == normalize(upstream["stdout"], item["mode"])
                           and normalize(local["stderr"], "command-names" if item["mode"] == "command-names" else "exact")
                           == normalize(upstream["stderr"], "command-names" if item["mode"] == "command-names" else "exact"))
        passed = same_output and local["exit_code"] == upstream["exit_code"] == item["exit_code"]
        status = "known-difference" if passed and item["mode"] == "partial-error" else "matched" if passed else "failed"
        results.append({**item, "passed": passed, "comparison": status, "upstream": upstream, "local": local,
                        "upstream_stdin": upstream_data.decode("utf-8", errors="backslashreplace"),
                        "local_stdin": local_data.decode("utf-8", errors="backslashreplace")})
        print(f"{status.upper()} {item['name']}")
        if not passed:
            for label, result in [("upstream", upstream), ("local", local)]:
                print(f"  {label}: exit={result['exit_code']} stdout={result['stdout']!r} stderr={result['stderr']!r}")
    failures = sum(not result["passed"] for result in results)
    known = sum(result["comparison"] == "known-difference" for result in results)
    print(f"{len(results) - failures - known} matched; {known} documented differences; {failures} unexplained differences ({len(results)} checks)")
    if options.report:
        options.report.write_text(json.dumps({"reference": version, "python": sys.version,
                                             "platform": platform.platform(),
                                             "node": run([options.node, "--version"])["stdout"].strip(),
                                             "results": results}, indent=2, ensure_ascii=False) + "\n")
    return bool(failures)


if __name__ == "__main__":
    sys.exit(main())
