import { describe, expect, it } from 'vitest';

import { csvcleanStream } from '@cli/commands/csvclean';
import { csvcut, csvcutStream } from '@cli/commands/csvcut';
import { csvformatStream } from '@cli/commands/csvformat';
import { csvgrepStream } from '@cli/commands/csvgrep';
import { csvjsonStream } from '@cli/commands/csvjson';
import { csvstackStream } from '@cli/commands/csvstack';
import { in2csvStream } from '@cli/commands/in2csv';
import { collectCliStreamResult, type StreamingCommandHandler } from '@cli/run';

const readers: Array<[string, StreamingCommandHandler, string[]]> = [
  ['clean', csvcleanStream, ['--length-mismatch']],
  ['cut', csvcutStream, ['-c', 'name']],
  ['format', csvformatStream, []],
  ['grep', csvgrepStream, ['-c', 'name', '-r', '.']],
  ['json', csvjsonStream, ['--stream', '-I', '-y', '0']],
  ['stack', csvstackStream, []],
  ['in2csv', in2csvStream, ['-f', 'csv', '-I', '-y', '0']],
];

describe('CSV command input encoding', () => {
  it.each(readers)(
    '%s rejects invalid UTF-8 instead of replacing data',
    async (_name, handler, argv) => {
      const context = {
        cwd: process.cwd(),
        env: {},
        stdinBuffer: Buffer.from([0x6e, 0x61, 0x6d, 0x65, 0x0a, 0xff, 0x0a]),
      };
      await expect(
        collectCliStreamResult(await handler([...argv, '-d', ','], context)),
      ).rejects.toThrow('Your file is not "utf-8-sig" encoded.');
    },
  );

  it.each(readers)(
    '%s rejects a truncated UTF-8 character at EOF',
    async (_name, handler, argv) => {
      const context = {
        cwd: process.cwd(),
        env: {},
        readStdinStream: async function* () {
          yield Buffer.from('name\n');
          yield Buffer.from([0xe2, 0x82]);
        },
      };
      await expect(
        collectCliStreamResult(await handler([...argv, '-d', ','], context)),
      ).rejects.toThrow('Your file is not "utf-8-sig" encoded.');
    },
  );

  it.each(readers)(
    '%s preserves UTF-8 characters split across chunks',
    async (_name, handler, argv) => {
      const context = {
        cwd: process.cwd(),
        env: {},
        readStdinStream: async function* () {
          for (const byte of Buffer.from('name\né€🙂\n')) yield Buffer.from([byte]);
        },
      };
      const result = await collectCliStreamResult(await handler([...argv, '-d', ','], context));
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('é€🙂');
      expect(result.stdout).not.toContain('�');
    },
  );

  it.each(readers)('%s honors the context encoding default', async (_name, handler, argv) => {
    const context = {
      cwd: process.cwd(),
      env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
      stdinBuffer: Buffer.from('name\né\n', 'latin1'),
    };
    const result = await collectCliStreamResult(await handler([...argv, '-d', ','], context));
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain('é');
    expect(result.stdout).not.toContain('�');
  });

  it.each(readers)(
    '%s gives explicit encoding precedence over environment',
    async (_name, handler, argv) => {
      const context = {
        cwd: process.cwd(),
        env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
        stdinBuffer: Buffer.from('name\né\n'),
      };
      const result = await collectCliStreamResult(
        await handler([...argv, '-d', ',', '-e', 'utf-8'], context),
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('é');
      expect(result.stdout).not.toContain('Ã');
    },
  );

  it('uses the same context default on buffered and streaming paths', async () => {
    const context = {
      cwd: process.cwd(),
      env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
      stdinBuffer: Buffer.from('name\né\n', 'latin1'),
    };
    const argv = ['-c', 'name', '-d', ','];
    const buffered = await csvcut(argv, context);
    expect(buffered.stdout).toBe('name\né\n');
    expect(await collectCliStreamResult(csvcutStream(argv, context))).toEqual(buffered);
  });
});
