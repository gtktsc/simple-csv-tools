import type { CliCommand, CliSnapshotExample } from '@csv-types/examples';

import { expandedCsvDatasets } from './expanded-datasets.js';

const tabularCommands: readonly CliCommand[] = [
  'simple-csv-clean',
  'simple-csv-cut',
  'simple-csv-format',
  'simple-csv-grep',
  'simple-csv-json',
  'simple-csv-look',
  'simple-csv-sort',
  'simple-csv-sql',
  'simple-csv-stat',
];

const tabularArgs = (command: CliCommand): string[] => {
  switch (command) {
    case 'simple-csv-clean':
      return ['--length-mismatch'];
    case 'simple-csv-cut':
      return ['-c', '1'];
    case 'simple-csv-format':
      return [];
    case 'simple-csv-grep':
      return ['-c', '1', '-r', '.*'];
    case 'simple-csv-json':
      return ['--no-inference'];
    case 'simple-csv-look':
      return ['--no-inference', '--max-rows', '5'];
    case 'simple-csv-sort':
      return ['--no-inference', '-c', '1'];
    case 'simple-csv-sql':
      return ['--snifflimit', '0', '--query', 'select * from stdin'];
    case 'simple-csv-stat':
      return ['--count', '--snifflimit', '0'];
    default:
      return [];
  }
};

/** Expanded stdin matrix shared by tabular CLI commands. */
export const expandedTabularSnapshotExamples: readonly CliSnapshotExample[] =
  tabularCommands.flatMap((command) =>
    expandedCsvDatasets.map((dataset) => ({
      command,
      title: `dataset ${dataset.id}`,
      args: tabularArgs(command),
      stdin: dataset.csv,
      coverage: { dataset: dataset.id, inputKinds: ['stdin'], dataTypes: dataset.dataTypes },
    })),
  );
