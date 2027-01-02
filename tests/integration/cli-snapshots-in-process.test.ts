import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { csvclean } from '@cli/commands/csvclean';
import { csvcut } from '@cli/commands/csvcut';
import { csvdedupe } from '@cli/commands/csvdedupe';
import { csvdiff } from '@cli/commands/csvdiff';
import { csvformat } from '@cli/commands/csvformat';
import { csvgrep } from '@cli/commands/csvgrep';
import { csvjoin } from '@cli/commands/csvjoin';
import { csvjs } from '@cli/commands/csvjs';
import { csvjson } from '@cli/commands/csvjson';
import { csvlook } from '@cli/commands/csvlook';
import { csvsort } from '@cli/commands/csvsort';
import { csvsql } from '@cli/commands/csvsql';
import { csvstack } from '@cli/commands/csvstack';
import { csvstat } from '@cli/commands/csvstat';
import { in2csv } from '@cli/commands/in2csv';
import { sql2csv } from '@cli/commands/sql2csv';
import { parseGlobalOutputOptions } from '@cli/output';
import type { CommandHandler } from '@cli/run';
import type { CliCommand } from '@csv-types/examples';

import {
  cliSnapshotExamples,
  formatCliSnapshot,
  getSnapshotRelativePath,
} from '../../src/examples/index.js';
import { repoRoot, runCommand } from '../helpers/run-command.js';

const handlers = {
  'simple-csv-clean': csvclean,
  'simple-csv-cut': csvcut,
  'simple-csv-dedupe': csvdedupe,
  'simple-csv-diff': csvdiff,
  'simple-csv-format': csvformat,
  'simple-csv-grep': csvgrep,
  'simple-csv-in2csv': in2csv,
  'simple-csv-join': csvjoin,
  'simple-csv-js': csvjs,
  'simple-csv-json': csvjson,
  'simple-csv-look': csvlook,
  'simple-csv-sort': csvsort,
  'simple-csv-sql': csvsql,
  'simple-csv-sql2csv': sql2csv,
  'simple-csv-stack': csvstack,
  'simple-csv-stat': csvstat,
} satisfies Record<CliCommand, CommandHandler>;

const snapshotDirectory = resolve(repoRoot, '__snapshots__/cli');

describe('CLI snapshots in process', () => {
  for (const example of cliSnapshotExamples) {
    it(`${example.command}: ${example.title}`, async () => {
      const outputOptions = parseGlobalOutputOptions(example.args);
      const result = await runCommand(handlers[example.command], outputOptions.argv, {
        cwd: repoRoot,
        env: {
          LC_ALL: 'C',
          NO_COLOR: '1',
          SIMPLE_CSV_TOOLS_ENCODING: 'utf-8-sig',
          TERM: 'dumb',
          TZ: 'UTC',
        },
        outputOptions: {
          output: outputOptions.output,
          force: outputOptions.force,
          mkdir: outputOptions.mkdir,
        },
        stdin: example.stdin,
      });
      const expected = await readFile(
        resolve(snapshotDirectory, getSnapshotRelativePath(example)),
        'utf8',
      );

      expect(result.exitCode).toBe(example.expectedExitCode ?? 0);
      expect(
        formatCliSnapshot(example, {
          code: result.exitCode,
          stdout: result.stdout,
          stderr: result.stderr,
        }),
      ).toBe(expected);
    });
  }
});
