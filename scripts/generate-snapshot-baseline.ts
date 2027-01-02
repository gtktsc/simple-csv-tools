import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { execa } from 'execa';

import { cliSnapshotExamples, getSnapshotRelativePath } from '../src/examples/index.js';

type BaselineEntry = {
  readonly id: string;
  readonly invocationSha256: string;
  readonly outputSha256: string;
};

type SnapshotBaseline = {
  readonly version: 1;
  readonly entries: readonly BaselineEntry[];
};

type AllowlistEntry = {
  readonly id: string;
  readonly oldOutputSha256: string;
  readonly newOutputSha256: string;
  readonly reason: string;
};

type SnapshotAllowlist = {
  readonly version: 1;
  readonly entries: readonly AllowlistEntry[];
};

const root = resolve(import.meta.dirname, '..');
const baselinePath = resolve(root, '__snapshots__/cli-baseline.json');
const allowlistPath = resolve(root, '__snapshots__/cli-baseline-allowlist.json');

if (process.argv.includes('--generate')) {
  await execa('npm', ['run', 'build', '--silent'], { cwd: root, stdio: 'inherit' });
  await execa(
    process.execPath,
    ['--import', 'tsx', resolve(root, 'src/scripts/generate-snapshots.ts')],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const invocation = (example: (typeof cliSnapshotExamples)[number]): string =>
  `${JSON.stringify({
    command: example.command,
    argv: [...example.args],
    stdin: example.stdin ?? null,
    expectedExitCode: example.expectedExitCode ?? 0,
  })}\n`;

const current: SnapshotBaseline = {
  version: 1,
  entries: cliSnapshotExamples
    .map((example) => {
      const id = getSnapshotRelativePath(example);
      return {
        id,
        invocationSha256: sha256(invocation(example)),
        outputSha256: sha256(readFileSync(resolve(root, '__snapshots__/cli', id), 'utf8')),
      };
    })
    .sort((left, right) => left.id.localeCompare(right.id)),
};

if (process.argv.includes('--create')) {
  writeFileSync(baselinePath, `${JSON.stringify(current, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  writeFileSync(allowlistPath, `${JSON.stringify({ version: 1, entries: [] }, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  process.stdout.write(`created ${current.entries.length} snapshot baseline entries\n`);
} else if (process.argv.includes('--update-help-allowlist')) {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as SnapshotBaseline;
  const previous = JSON.parse(readFileSync(allowlistPath, 'utf8')) as SnapshotAllowlist;
  const reviewed = new Map(previous.entries.map((entry) => [entry.id, entry]));
  const currentById = new Map(current.entries.map((entry) => [entry.id, entry]));
  const entries = baseline.entries.flatMap((entry): readonly AllowlistEntry[] => {
    const actual = currentById.get(entry.id);
    if (actual === undefined) {
      throw new Error(`Missing original snapshot example: ${entry.id}`);
    }
    if (actual.invocationSha256 !== entry.invocationSha256) {
      throw new Error(`Original snapshot invocation changed: ${entry.id}`);
    }
    if (actual.outputSha256 === entry.outputSha256) {
      return [];
    }

    const output = readFileSync(resolve(root, '__snapshots__/cli', entry.id), 'utf8');
    if (!/(?:usage:|options:)/i.test(output)) {
      const review = reviewed.get(entry.id);
      if (review?.newOutputSha256 === actual.outputSha256) return [review];
      throw new Error(`Changed snapshot is not help or usage output: ${entry.id}`);
    }

    return [
      {
        id: entry.id,
        oldOutputSha256: entry.outputSha256,
        newOutputSha256: actual.outputSha256,
        reason: 'help/usage updated for new options',
      },
    ];
  });
  const allowlist: SnapshotAllowlist = { version: 1, entries };
  writeFileSync(allowlistPath, `${JSON.stringify(allowlist, null, 2)}\n`, 'utf8');
  process.stdout.write(`allowlisted ${entries.length} help/usage snapshot changes\n`);
} else {
  const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as SnapshotBaseline;
  const allowlist = JSON.parse(readFileSync(allowlistPath, 'utf8')) as SnapshotAllowlist;
  const currentById = new Map(current.entries.map((entry) => [entry.id, entry]));
  const changes = new Map(allowlist.entries.map((entry) => [entry.id, entry]));

  for (const entry of baseline.entries) {
    const actual = currentById.get(entry.id);
    if (actual === undefined) {
      throw new Error(`Missing original snapshot example: ${entry.id}`);
    }
    if (actual.invocationSha256 !== entry.invocationSha256) {
      throw new Error(`Original snapshot invocation changed: ${entry.id}`);
    }
    if (actual.outputSha256 === entry.outputSha256) {
      if (changes.has(entry.id)) {
        throw new Error(`Stale allowlist entry: ${entry.id}`);
      }
      continue;
    }

    const allowed = changes.get(entry.id);
    if (
      allowed === undefined ||
      allowed.oldOutputSha256 !== entry.outputSha256 ||
      allowed.newOutputSha256 !== actual.outputSha256 ||
      allowed.reason.trim() === ''
    ) {
      throw new Error(`Snapshot output changed without an exact allowlist entry: ${entry.id}`);
    }
    const output = readFileSync(resolve(root, '__snapshots__/cli', entry.id), 'utf8');
    if (/^help\/usage/i.test(allowed.reason) && !/(?:usage:|options:)/i.test(output)) {
      throw new Error(`Allowlisted snapshot is not help or usage output: ${entry.id}`);
    }
    changes.delete(entry.id);
  }
  if (changes.size > 0) {
    throw new Error(`Unknown allowlist entries: ${[...changes.keys()].join(', ')}`);
  }
  process.stdout.write(`verified ${baseline.entries.length} original snapshot baseline entries\n`);
}
