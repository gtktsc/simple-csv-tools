import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { csvsqlStream } from '@cli/commands/csvsql';
import { parseCsvsqlArgs } from '@cli/commands/csvsql-args';
import { positionalWorkflowSources } from '@cli/commands/csvsql-script/input';
import { type CliContext, collectCliStreamResult } from '@cli/run';

const directories: string[] = [];
const queryArgs = [
  '--infer-schema',
  '--tables',
  'people',
  '--query',
  'SELECT name FROM people',
  '-d',
  ',',
];

const directory = async (): Promise<string> => {
  const path = await mkdtemp(join(tmpdir(), 'csvsql-stdin-encoding-'));
  directories.push(path);
  return path;
};

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

const providers: Array<[string, (bytes: Buffer, text: string) => Partial<CliContext>]> = [
  ['text', (_bytes, text) => ({ stdin: text })],
  ['text reader', (_bytes, text) => ({ readStdin: async () => text })],
  ['buffer', (bytes) => ({ stdinBuffer: bytes })],
  ['buffer reader', (bytes) => ({ readStdinBuffer: async () => bytes })],
  [
    'stream',
    (bytes) => ({
      readStdinStream: async function* () {
        yield bytes;
      },
    }),
  ],
];

describe.each(providers)('SQL stdin from %s', (_name, provider) => {
  it.each([false, true])(
    'uses context encoding exactly once with explicit stdin %j',
    async (explicit) => {
      const text = 'name\né\n';
      const result = await collectCliStreamResult(
        csvsqlStream([...queryArgs, ...(explicit ? ['-'] : [])], {
          cwd: await directory(),
          env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
          ...provider(Buffer.from(text, 'latin1'), text),
        }),
      );
      expect(result).toEqual({
        exitCode: 0,
        stdout: text,
        stderr: 'records: read=1 accepted=1 rejected=0\n',
      });
    },
  );

  it('preserves Unicode and a BOM with explicit encoding overriding the environment', async () => {
    const text = '\uFEFFname\né€🙂\n';
    const result = await collectCliStreamResult(
      csvsqlStream([...queryArgs, '-e', 'utf-16le', '-'], {
        cwd: await directory(),
        env: { SIMPLE_CSV_TOOLS_ENCODING: 'ascii' },
        ...provider(Buffer.from(text, 'utf16le'), text),
      }),
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('name\né€🙂\n');
  });
});

describe('SQL stdin materialization', () => {
  it.each(['no provider', 'unavailable text', 'unavailable bytes'] as const)(
    'materializes empty stdin with %s instead of undefined text',
    async (provider) => {
      const cwd = await directory();
      const readStdin = vi.fn(async () => undefined);
      const readStdinBuffer = vi.fn(async () => undefined);
      const context: CliContext = {
        cwd,
        env: { SIMPLE_CSV_TOOLS_ENCODING: 'utf-16le' },
        ...(provider === 'no provider' ? {} : { readStdin }),
        ...(provider === 'unavailable bytes' ? { readStdinBuffer } : {}),
      };
      const sources = await positionalWorkflowSources(await parseCsvsqlArgs(['-']), context, cwd);
      expect(sources).toHaveLength(1);
      expect(await readFile(sources[0].path)).toEqual(Buffer.alloc(0));
      expect(readStdin).toHaveBeenCalledTimes(provider === 'no provider' ? 0 : 1);
      expect(readStdinBuffer).toHaveBeenCalledTimes(provider === 'unavailable bytes' ? 1 : 0);
    },
  );

  it('retains file order and reads repeated stdin selectors once', async () => {
    const cwd = await directory();
    const readStdinStream = vi.fn(async function* () {
      yield Buffer.from('name\né\n', 'latin1');
    });
    const sources = await positionalWorkflowSources(
      await parseCsvsqlArgs(['before.csv', '-', 'after.csv', '-']),
      { cwd, env: {}, readStdinStream },
      cwd,
    );
    expect(sources.map(({ path }) => path)).toEqual([
      join(cwd, 'before.csv'),
      join(cwd, 'stdin.csv'),
      join(cwd, 'after.csv'),
      join(cwd, 'stdin.csv'),
    ]);
    expect(readStdinStream).toHaveBeenCalledOnce();
    expect(await readFile(sources[1].path)).toEqual(Buffer.from('name\né\n', 'latin1'));
  });

  it('gives preloaded bytes precedence over text and lazy providers', async () => {
    const readStdinStream = vi.fn(async function* () {
      yield Buffer.from('name\nwrong\n');
    });
    const result = await collectCliStreamResult(
      csvsqlStream(queryArgs, {
        cwd: await directory(),
        env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' },
        stdinBuffer: Buffer.from('name\né\n', 'latin1'),
        stdin: 'name\nwrong\n',
        readStdinStream,
      }),
    );
    expect(result.stdout).toBe('name\né\n');
    expect(readStdinStream).not.toHaveBeenCalled();
  });

  it('gives preloaded text precedence over lazy providers', async () => {
    const readStdinStream = vi.fn(async function* () {
      yield Buffer.from('name\nwrong\n');
    });
    const result = await collectCliStreamResult(
      csvsqlStream(queryArgs, {
        cwd: await directory(),
        env: { SIMPLE_CSV_TOOLS_ENCODING: 'ascii' },
        stdin: 'name\né\n',
        readStdinStream,
      }),
    );
    expect(result.stdout).toBe('name\né\n');
    expect(readStdinStream).not.toHaveBeenCalled();
  });

  it.each([
    ['invalid UTF-8', Buffer.from([0xff]), 'utf-8-sig'],
    ['truncated UTF-8', Buffer.from([0xe2, 0x82]), 'utf-8-sig'],
    ['invalid ASCII', Buffer.from([0xff]), 'ascii'],
  ] as const)('rejects %s bytes without repairing the spool', async (_name, suffix, encoding) => {
    const bytes = Buffer.concat([Buffer.from('name\n'), suffix]);
    const result = await collectCliStreamResult(
      csvsqlStream([...queryArgs, '-'], {
        cwd: await directory(),
        env: { SIMPLE_CSV_TOOLS_ENCODING: encoding },
        stdinBuffer: bytes,
      }),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain(`Your file is not "${encoding}" encoded.`);
  });

  it('uses the input encoding for adjacent files and UTF-8 for decoded stdin', async () => {
    const cwd = await directory();
    const input = join(cwd, 'people.csv');
    const script = join(cwd, 'query.sql');
    await writeFile(input, Buffer.from('name\nà\n', 'latin1'));
    await writeFile(script, 'CREATE TABLE result AS SELECT name FROM people ORDER BY rowid;');
    const result = await collectCliStreamResult(
      csvsqlStream(
        [
          input,
          '-',
          '--infer-schema',
          '--tables',
          'people',
          '-d',
          ',',
          '--script',
          script,
          '--result',
          'result=-',
          '--execution-manifest',
          join(cwd, 'execution.json'),
        ],
        { cwd, env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' }, stdin: 'name\né€🙂\n' },
      ),
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('name\nà\né€🙂\n');
  });
});
