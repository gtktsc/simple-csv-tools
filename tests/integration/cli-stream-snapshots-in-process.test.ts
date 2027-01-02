import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { csvcleanStream } from '@cli/commands/csvclean';
import { csvcutStream } from '@cli/commands/csvcut';
import { csvdedupeStream } from '@cli/commands/csvdedupe';
import { csvformatStream } from '@cli/commands/csvformat';
import { csvgrepStream } from '@cli/commands/csvgrep';
import { csvjsonStream } from '@cli/commands/csvjson';
import { csvsqlStream } from '@cli/commands/csvsql';
import { csvstackStream } from '@cli/commands/csvstack';
import { in2csvStream } from '@cli/commands/in2csv';
import { sql2csvStream } from '@cli/commands/sql2csv';
import { parseGlobalOutputOptions } from '@cli/output';
import { type CliContext, collectCliStreamResult, type StreamingCommandHandler } from '@cli/run';
import type { CliCommand } from '@csv-types/examples';

import {
  cliSnapshotExamples,
  formatCliSnapshot,
  getSnapshotRelativePath,
} from '../../src/examples/index.js';
import { repoRoot } from '../helpers/run-command.js';

const handlers = new Map<CliCommand, StreamingCommandHandler>([
  ['simple-csv-clean', csvcleanStream],
  ['simple-csv-cut', csvcutStream],
  ['simple-csv-dedupe', csvdedupeStream],
  ['simple-csv-format', csvformatStream],
  ['simple-csv-grep', csvgrepStream],
  ['simple-csv-in2csv', in2csvStream],
  ['simple-csv-json', csvjsonStream],
  ['simple-csv-sql', csvsqlStream],
  ['simple-csv-sql2csv', sql2csvStream],
  ['simple-csv-stack', csvstackStream],
]);

const examples = cliSnapshotExamples.filter(
  (example) => (example.expectedExitCode ?? 0) === 0 && handlers.has(example.command),
);
const snapshotDirectory = resolve(repoRoot, '__snapshots__/cli');

describe('streaming CLI snapshots in process', () => {
  for (const example of examples) {
    it(`${example.command}: ${example.title}`, async () => {
      const outputOptions = parseGlobalOutputOptions(example.args);
      const context: CliContext = {
        cwd: repoRoot,
        env: {
          ...process.env,
          LC_ALL: 'C',
          NO_COLOR: '1',
          SIMPLE_CSV_TOOLS_ENCODING: 'utf-8-sig',
          TERM: 'dumb',
          TZ: 'UTC',
        },
        stdin: example.stdin,
        outputOptions: {
          output: outputOptions.output,
          force: outputOptions.force,
          mkdir: outputOptions.mkdir,
        },
      };
      const handler = handlers.get(example.command);
      if (!handler) throw new Error(`missing streaming handler: ${example.command}`);
      const result = await collectCliStreamResult(await handler(outputOptions.argv, context));
      const expected = await readFile(
        resolve(snapshotDirectory, getSnapshotRelativePath(example)),
        'utf8',
      );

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
