import { CLI_COMMANDS } from '@constants/commands';
import type { CliSnapshotExample } from '@csv-types/examples';

/** Parser-failure snapshots proving every executable's nonzero exit contract. */
export const exitCodeSnapshotExamples: readonly CliSnapshotExample[] = CLI_COMMANDS.map(
  (command) => ({
    command,
    title: 'exit code invalid option',
    args: ['--snapshot-invalid-option'],
    expectedExitCode: 2,
  }),
);
