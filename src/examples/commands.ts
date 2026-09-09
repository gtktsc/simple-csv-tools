import { csvcut } from '@cli/commands/csvcut';
import type { Example } from '@csv-types/examples';

const SOURCE_CSV = 'name,score\nAda,10\nGrace,12\n';

/** Contributor example: invoke an internal CLI handler without creating a child process. */
export const commandHandlerExample: Example = {
  title: 'Command handler: csvcut',
  description:
    'Contributor-only: call the internal csvcut handler with explicit arguments and stdin.',
  render: async () => {
    const result = await csvcut(['-c', 'name'], {
      cwd: process.cwd(),
      env: {},
      stdin: SOURCE_CSV,
    });
    if (result.exitCode !== 0) {
      throw new Error(result.stderr || `csvcut exited with code ${result.exitCode}`);
    }

    return result.stdout;
  },
};
