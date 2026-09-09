import type { Example } from '@csv-types/examples';

import { csvRowsExample, dictionaryRowsExample } from './basics.js';
import { commandHandlerExample } from './commands.js';
import { streamingRowsExample } from './streaming.js';

/** Complete ordered catalog used by tests and the example runner. */
export const examples: readonly Example[] = [
  csvRowsExample,
  dictionaryRowsExample,
  commandHandlerExample,
  streamingRowsExample,
];
