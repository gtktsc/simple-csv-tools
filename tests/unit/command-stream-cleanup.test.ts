import { describe, expect, it } from 'vitest';

import { csvcutStream } from '@cli/commands/csvcut';
import { csvformatStream } from '@cli/commands/csvformat';
import { csvgrepStream } from '@cli/commands/csvgrep';
import { csvjsonStream } from '@cli/commands/csvjson';
import { csvstackStream } from '@cli/commands/csvstack';
import { in2csvStream } from '@cli/commands/in2csv';
import type { StreamingCommandHandler } from '@cli/run';

const streamingCommands: Array<[string, StreamingCommandHandler, string[]]> = [
  ['csvcut', csvcutStream, ['-c', 'a']],
  ['csvgrep', csvgrepStream, ['-c', 'a', '-m', 'value']],
  ['csvformat', csvformatStream, []],
  ['csvjson', csvjsonStream, ['--stream', '-I', '-y', '0']],
  ['csvstack', csvstackStream, []],
  ['in2csv', in2csvStream, ['-f', 'csv', '-I', '-y', '0']],
];

describe('command input stream ownership', () => {
  it.each(streamingCommands)(
    '%s closes input when output stops early',
    async (_name, run, args) => {
      let closed = false;
      async function* input(): AsyncIterable<Uint8Array> {
        try {
          yield Buffer.from('a,b\n');
          for (let index = 0; index < 100; index += 1) {
            yield Buffer.from(`value,${'x'.repeat(32_768)}\n`);
          }
        } finally {
          closed = true;
        }
      }

      const result = await run(args, { cwd: process.cwd(), env: {}, readStdinStream: input });
      const iterator = result.stdout[Symbol.asyncIterator]();
      expect((await iterator.next()).done).toBe(false);
      await iterator.return?.();

      expect(closed).toBe(true);
    },
  );

  it.each([false, true])(
    'preserves column failure while closing input (cleanup fails: %s)',
    async (cleanupFails) => {
      let closed = false;
      async function* input(): AsyncIterable<Uint8Array> {
        try {
          yield Buffer.from('a,b\n');
          yield Buffer.from('1,2\n');
        } finally {
          closed = true;
          if (cleanupFails) await Promise.reject(new Error('cleanup failed'));
        }
      }
      const result = csvcutStream(['-c', 'missing'], {
        cwd: process.cwd(),
        env: {},
        readStdinStream: input,
      });

      await expect(result.stdout[Symbol.asyncIterator]().next()).rejects.toThrow('missing');
      expect(closed).toBe(true);
    },
  );
});
