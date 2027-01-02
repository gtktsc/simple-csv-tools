import type { CliSnapshotExample, CliSnapshotResult } from '@csv-types/examples';

import { columnTypeSnapshotExamples } from './cli-snapshot-groups/column-types.js';
import { csvcleanSnapshotExamples } from './cli-snapshot-groups/csvclean.js';
import { csvcutSnapshotExamples } from './cli-snapshot-groups/csvcut.js';
import { csvdedupeSnapshotExamples } from './cli-snapshot-groups/csvdedupe.js';
import { csvdiffSnapshotExamples } from './cli-snapshot-groups/csvdiff.js';
import { csvformatSnapshotExamples } from './cli-snapshot-groups/csvformat.js';
import { csvgrepSnapshotExamples } from './cli-snapshot-groups/csvgrep.js';
import { csvjoinSnapshotExamples } from './cli-snapshot-groups/csvjoin.js';
import { csvjsSnapshotExamples } from './cli-snapshot-groups/csvjs.js';
import { csvjsonSnapshotExamples } from './cli-snapshot-groups/csvjson.js';
import { csvlookSnapshotExamples } from './cli-snapshot-groups/csvlook.js';
import { csvsortSnapshotExamples } from './cli-snapshot-groups/csvsort.js';
import { csvsqlSnapshotExamples } from './cli-snapshot-groups/csvsql.js';
import { csvstackSnapshotExamples } from './cli-snapshot-groups/csvstack.js';
import { csvstatSnapshotExamples } from './cli-snapshot-groups/csvstat.js';
import { exitCodeSnapshotExamples } from './cli-snapshot-groups/exit-codes.js';
import { expandedJavascriptSnapshotExamples } from './cli-snapshot-groups/expanded-javascript.js';
import { expandedSpecializedSnapshotExamples } from './cli-snapshot-groups/expanded-specialized.js';
import { expandedTabularOptionSnapshotExamples } from './cli-snapshot-groups/expanded-tabular-options.js';
import { expandedTabularSnapshotExamples } from './cli-snapshot-groups/expanded-tabular.js';
import { in2csvSnapshotExamples } from './cli-snapshot-groups/in2csv.js';
import { sql2csvSnapshotExamples } from './cli-snapshot-groups/sql2csv.js';

const quoteArgument = (argument: string): string => {
  if (/^[\w./:=+-]+$/.test(argument)) {
    return argument;
  }

  return `'${argument.replaceAll("'", `'\\''`)}'`;
};

const normalizeRuntimeLocations = (value: string): string =>
  value.replace(/^.*[\\/](?:src|dist)[\\/][^:\n]+?\.(?:ts|js):\d+:/gm, '<package>:');

const showControlCharacters = (value: string): string =>
  normalizeRuntimeLocations(value).replaceAll('\u001b', '\\x1b').replaceAll('\r', '\\r');

const formatStream = (value: string): string =>
  value === '' ? '<empty>\n' : showControlCharacters(value).replace(/\n?$/, '\n');

/** Canonical CLI examples, including the full compatibility matrix. */
export const cliSnapshotExamples: readonly CliSnapshotExample[] = [
  ...csvcleanSnapshotExamples,
  ...csvcutSnapshotExamples,
  ...csvdedupeSnapshotExamples,
  ...csvdiffSnapshotExamples,
  ...csvformatSnapshotExamples,
  ...csvgrepSnapshotExamples,
  ...csvjoinSnapshotExamples,
  ...csvjsonSnapshotExamples,
  ...csvjsSnapshotExamples,
  ...csvlookSnapshotExamples,
  ...csvsortSnapshotExamples,
  ...csvsqlSnapshotExamples,
  ...csvstackSnapshotExamples,
  ...csvstatSnapshotExamples,
  ...in2csvSnapshotExamples,
  ...sql2csvSnapshotExamples,
  ...expandedTabularSnapshotExamples,
  ...expandedSpecializedSnapshotExamples,
  ...expandedTabularOptionSnapshotExamples,
  ...expandedJavascriptSnapshotExamples,
  ...exitCodeSnapshotExamples,
  ...columnTypeSnapshotExamples,
];

/** Format invocation and exact result as reviewable plain text. */
export const formatCliSnapshot = (
  example: CliSnapshotExample,
  result: CliSnapshotResult,
): string => {
  return [
    `$ ${example.command} ${example.args.map(quoteArgument).join(' ')}`.trimEnd(),
    example.stdin === undefined ? '' : `stdin:\n${showControlCharacters(example.stdin)}`,
    `exit code: ${result.code === null ? 'null' : result.code}`,
    `stdout:\n${formatStream(result.stdout)}`,
    `stderr:\n${formatStream(result.stderr)}`,
  ]
    .filter(Boolean)
    .join('\n');
};
