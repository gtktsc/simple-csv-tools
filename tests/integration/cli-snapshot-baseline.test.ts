import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { cliSnapshotExamples, getSnapshotRelativePath } from '../../src/examples/index.js';
import { repoRoot } from '../helpers/run-command.js';

type BaselineEntry = {
  readonly id: string;
  readonly invocationSha256: string;
  readonly outputSha256: string;
};

type AllowlistEntry = {
  readonly id: string;
  readonly oldOutputSha256: string;
  readonly newOutputSha256: string;
  readonly reason: string;
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const invocationHash = (example: (typeof cliSnapshotExamples)[number]): string =>
  sha256(
    `${JSON.stringify({
      command: example.command,
      argv: [...example.args],
      stdin: example.stdin ?? null,
      expectedExitCode: example.expectedExitCode ?? 0,
    })}\n`,
  );

describe('CLI snapshot compatibility baseline', () => {
  it('preserves every original identifier, invocation, and output hash', async () => {
    const baseline = JSON.parse(
      await readFile(resolve(repoRoot, '__snapshots__/cli-baseline.json'), 'utf8'),
    ) as { readonly version: number; readonly entries: readonly BaselineEntry[] };
    const allowlist = JSON.parse(
      await readFile(resolve(repoRoot, '__snapshots__/cli-baseline-allowlist.json'), 'utf8'),
    ) as { readonly version: number; readonly entries: readonly AllowlistEntry[] };
    const examples = new Map(
      cliSnapshotExamples.map((example) => [getSnapshotRelativePath(example), example]),
    );
    const changes = new Map(allowlist.entries.map((entry) => [entry.id, entry]));

    expect(baseline.version).toBe(1);
    expect(baseline.entries).toHaveLength(1_643);
    expect(new Set(baseline.entries.map(({ id }) => id)).size).toBe(baseline.entries.length);
    expect(allowlist.version).toBe(1);
    expect(new Set(allowlist.entries.map(({ id }) => id)).size).toBe(allowlist.entries.length);

    for (const entry of baseline.entries) {
      const example = examples.get(entry.id);
      expect(example, `missing original snapshot example: ${entry.id}`).toBeDefined();
      if (example === undefined) throw new Error(`missing original snapshot example: ${entry.id}`);
      expect(invocationHash(example), `changed invocation: ${entry.id}`).toBe(
        entry.invocationSha256,
      );

      const output = await readFile(resolve(repoRoot, '__snapshots__/cli', entry.id), 'utf8');
      const outputHash = sha256(output);
      const allowed = changes.get(entry.id);
      if (allowed === undefined) {
        expect(outputHash, `changed output without allowlist: ${entry.id}`).toBe(
          entry.outputSha256,
        );
      } else {
        expect(allowed.oldOutputSha256).toBe(entry.outputSha256);
        expect(allowed.newOutputSha256).toBe(outputHash);
        expect(allowed.reason.trim()).not.toBe('');
        if (allowed.reason.startsWith('help/usage')) expect(output).toMatch(/(?:usage:|options:)/i);
      }
    }

    expect([...changes.keys()].sort()).toEqual(allowlist.entries.map(({ id }) => id).sort());
  });
});
