import { describe, expect, it } from 'vitest';

import { csvstack, csvstackStream } from '@cli/commands/csvstack';
import { collectCliStreamResult } from '@cli/run';

import { fixturePath } from '../helpers/run-command.js';

const cwd = process.cwd();

const expectStreamMatchesBuffered = async (args: string[], stdin = ''): Promise<void> => {
  const context = { cwd, env: {}, stdin };
  const [buffered, streamed] = await Promise.all([
    csvstack(args, context),
    collectCliStreamResult(csvstackStream(args, context)),
  ]);
  expect(streamed).toEqual(buffered);
};

describe('csvstack conditional streaming', () => {
  it('uses the last duplicate input header', async () => {
    const context = { cwd, env: {}, stdin: ',,\nleft,middle,right\n' };
    const expected = { exitCode: 0, stdout: '""\nright\n', stderr: '' };

    await expect(csvstack([], context)).resolves.toEqual(expected);
  });

  it.each([
    { name: 'empty stdin', args: [], stdin: '' },
    { name: 'headerless numbered BOM', args: ['-H', '-l', '--add-bom'], stdin: '1,2\n3,4\n' },
    { name: 'empty headerless stdin', args: ['-H'], stdin: '' },
    { name: 'stdin filename group', args: ['--filenames', '-n', 'source'], stdin: 'a,b\n1,2\n' },
    {
      name: 'explicit groups',
      args: ['-g', 'first,second', fixturePath('dummy.csv'), fixturePath('dummy.csv')],
      stdin: '',
    },
    {
      name: 'file-name groups',
      args: ['--filenames', fixturePath('dummy.csv'), fixturePath('dates.csv')],
      stdin: '',
    },
  ])('matches buffered output for $name', async ({ args, stdin }) => {
    await expectStreamMatchesBuffered(args, stdin);
  });

  it.each([1, 2, 3])(
    'preserves a sole empty header across %i-byte stdin chunks',
    async (chunkSize) => {
      const stdin = '""\nvalue\n';
      const buffered = await csvstack([], { cwd, env: {}, stdin });
      const streamed = await collectCliStreamResult(
        csvstackStream([], {
          cwd,
          env: {},
          readStdinStream: () => chunkedBytes(stdin, chunkSize),
        }),
      );

      expect(buffered).toEqual({ exitCode: 0, stdout: '""\nvalue\n', stderr: '' });
      expect(streamed).toEqual(buffered);
    },
  );

  it.each([
    {
      name: 'group-count error',
      args: ['-g', 'only', fixturePath('dummy.csv'), fixturePath('dummy.csv')],
    },
    { name: 'legacy encoding', args: ['-e', 'windows-1252'] },
    { name: 'quote-nonnumeric input', args: ['-u', '2'] },
    { name: 'quote-strings input', args: ['-u', '4'] },
    { name: 'quote-not-null input', args: ['-u', '5'] },
    { name: 'skip initial space', args: ['-S'] },
  ])('uses the buffered path for $name', async ({ args }) => {
    const quotedInput = args.includes('2') || args.includes('4') ? '"a","b"\n1,2\n' : 'a,b\n1,2\n';
    await expectStreamMatchesBuffered(args, quotedInput);
  });

  it('rejects an extra streamed field after yielding the header', async () => {
    await expect(csvstack([], { cwd, env: {}, stdin: 'a,b\n1,2,3\n' })).resolves.toEqual({
      exitCode: 1,
      stdout: 'a,b\n',
      stderr: 'ValueError: dict contains fields not in fieldnames: None\n',
    });
    await expect(
      collectCliStreamResult(
        csvstackStream([], {
          cwd,
          env: {},
          stdin: 'a,b\n1,2,3\n',
        }),
      ),
    ).rejects.toThrow('ValueError: dict contains fields not in fieldnames: None');
  });
});

async function* chunkedBytes(value: string, size: number): AsyncIterable<Uint8Array> {
  const bytes = Buffer.from(value);
  for (let offset = 0; offset < bytes.length; offset += size) {
    yield bytes.subarray(offset, offset + size);
  }
}
