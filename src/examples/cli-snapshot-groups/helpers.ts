import type { CliCommand, CliSnapshotExample } from '@csv-types/examples';

type CliSnapshotCase = Omit<CliSnapshotExample, 'command'>;

/** Attach one command to a readable list of command-specific snapshot cases. */
export const defineCliSnapshots = (
  command: CliCommand,
  cases: readonly CliSnapshotCase[],
): readonly CliSnapshotExample[] => {
  return cases.map((example) => ({ command, ...example }));
};
