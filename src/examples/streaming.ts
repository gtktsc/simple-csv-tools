import { Readable } from 'node:stream';

import type { Example } from '@csv-types/examples';
import { parseCsvStream } from '@services/csv';

const csvChunks = (): AsyncIterable<Uint8Array> => {
  return Readable.from([Buffer.from('name,score\nAda,'), Buffer.from('10\nGrace,12\n')]);
};

/** Parse CSV incrementally from byte chunks. */
export const streamingRowsExample: Example = {
  title: 'Streaming rows',
  description: 'Consume CSV records incrementally from an async byte stream.',
  render: async () => {
    const lines: string[] = [];
    for await (const row of parseCsvStream(csvChunks())) {
      lines.push(JSON.stringify(row));
    }

    return lines.join('\n');
  },
};
