import { readdir, readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CLI_COMMANDS } from '@constants/commands';

import {
  assertUniqueSnapshotPaths,
  type CliSnapshotExample,
  cliSnapshotExamples,
  formatCliSnapshot,
  getSnapshotRelativePath,
  runCliSnapshotExample,
} from '../../src/examples/index.js';
import { repoRoot } from '../helpers/run-command.js';

const snapshotDirectory = resolve(repoRoot, '__snapshots__/cli');

describe('CLI snapshot catalog', () => {
  it('preserves 1,633 baseline scenarios and appends new workflow coverage', () => {
    const invocationKeys = cliSnapshotExamples.map(({ args, command, stdin }) =>
      JSON.stringify([command, args, stdin ?? null]),
    );
    const examplesPerCommand = new Map(
      CLI_COMMANDS.map((command) => [
        command,
        cliSnapshotExamples.filter((example) => example.command === command).length,
      ]),
    );

    expect(cliSnapshotExamples).toHaveLength(1_667);
    expect(new Set(invocationKeys)).toHaveLength(cliSnapshotExamples.length);
    expect(Object.fromEntries(examplesPerCommand)).toEqual({
      'simple-csv-clean': 104,
      'simple-csv-cut': 105,
      'simple-csv-dedupe': 7,
      'simple-csv-diff': 5,
      'simple-csv-format': 106,
      'simple-csv-grep': 105,
      'simple-csv-in2csv': 40,
      'simple-csv-join': 38,
      'simple-csv-js': 545,
      'simple-csv-json': 106,
      'simple-csv-look': 105,
      'simple-csv-sort': 105,
      'simple-csv-sql': 111,
      'simple-csv-sql2csv': 38,
      'simple-csv-stack': 43,
      'simple-csv-stat': 104,
    });
  });

  it('snapshots nonzero exits for every executable', () => {
    const commands = cliSnapshotExamples
      .filter(({ expectedExitCode }) => expectedExitCode !== undefined && expectedExitCode !== 0)
      .map(({ command }) => command);

    expect(new Set(commands)).toEqual(new Set(CLI_COMMANDS));
  });

  it('covers every executable with unique grouped paths', () => {
    expect(new Set(cliSnapshotExamples.map(({ command }) => command))).toEqual(
      new Set(CLI_COMMANDS),
    );
    expect(() => {
      assertUniqueSnapshotPaths(cliSnapshotExamples);
    }).not.toThrow();
  });

  it('matches the package bin contract', async () => {
    const packageJson = JSON.parse(await readFile(resolve(repoRoot, 'package.json'), 'utf8')) as {
      bin?: Record<string, string>;
    };

    expect(Object.keys(packageJson.bin ?? {}).sort()).toEqual([...CLI_COMMANDS].sort());
  });

  it('rejects titles that normalize to the same command path', () => {
    const duplicates: readonly CliSnapshotExample[] = [
      { command: 'simple-csv-cut', title: 'Select names', args: [] },
      { command: 'simple-csv-cut', title: 'select--names', args: [] },
    ];

    expect(() => {
      assertUniqueSnapshotPaths(duplicates);
    }).toThrow('Snapshot path collision');
  });

  it('rejects titles without a filesystem-safe name', () => {
    expect(() =>
      getSnapshotRelativePath({
        command: 'simple-csv-cut',
        title: '!!!',
        args: [],
      }),
    ).toThrow('Snapshot title must contain a filename-safe character');
  });

  it('contains no stale snapshot files outside the catalog', async () => {
    const files = (await readdir(snapshotDirectory, { recursive: true }))
      .filter((path) => path.endsWith('.txt'))
      .map((path) => path.split(sep).join('/'))
      .sort();
    const expected = cliSnapshotExamples.map(getSnapshotRelativePath).sort();

    expect(files).toEqual(expected);
  });

  for (const example of cliSnapshotExamples) {
    it(`matches snapshot: ${example.command}: ${example.title}`, async () => {
      const result = runCliSnapshotExample(example, { projectRootPath: repoRoot });
      const expected = await readFile(
        resolve(snapshotDirectory, getSnapshotRelativePath(example)),
        'utf8',
      );

      expect(result.code).toBe(example.expectedExitCode ?? 0);
      expect(formatCliSnapshot(example, result)).toBe(expected);
    });
  }
});
