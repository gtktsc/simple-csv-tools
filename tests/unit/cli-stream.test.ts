import { describe, expect, it } from 'vitest';

import { csvcutStream } from '@cli/commands/csvcut';
import { csvformatStream } from '@cli/commands/csvformat';
import { csvgrepStream } from '@cli/commands/csvgrep';
import { csvstackStream } from '@cli/commands/csvstack';
import { type CliChunk, type CliStreamResult, collectCliStreamResult } from '@cli/run';

async function* chunks(values: readonly CliChunk[]): AsyncIterable<CliChunk> {
  for (const value of values) {
    yield value;
  }
}

describe('collectCliStreamResult', () => {
  it('collects text and binary chunks without changing buffered result shape', async () => {
    const streamResult: CliStreamResult = {
      exitCode: Promise.resolve(2),
      stdout: chunks(['a', Uint8Array.from([0x62, 0x0a])]),
      stderr: chunks([Uint8Array.from([0x65]), 'rr\n']),
    };

    await expect(collectCliStreamResult(streamResult)).resolves.toEqual({
      exitCode: 2,
      stdout: 'ab\n',
      stderr: 'err\n',
    });
  });

  it('propagates errors raised after partial output', async () => {
    async function* failing(): AsyncIterable<CliChunk> {
      yield 'header\n';
      throw new Error('late parse failure');
    }

    await expect(
      collectCliStreamResult({
        exitCode: 0,
        stdout: failing(),
        stderr: chunks([]),
      }),
    ).rejects.toThrow('late parse failure');
  });
});

describe('csvcutStream', () => {
  it('quotes a selected single empty field', async () => {
    const result = await collectCliStreamResult(
      csvcutStream(['-c', '1'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'a,b\n,\n1,\n',
      }),
    );

    expect(result).toEqual({ exitCode: 0, stdout: 'a\n""\n1\n', stderr: '' });
  });

  it('accepts quotes inside unquoted fields in non-strict mode', async () => {
    const result = await collectCliStreamResult(
      csvcutStream(['-c', '1'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'a,b\n1,x"y\n',
      }),
    );

    expect(result).toEqual({ exitCode: 0, stdout: 'a\n1\n', stderr: '' });
  });

  it('emits complete records before stdin ends', async () => {
    let releaseInput!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('name,value\na,1\n');
      await blocked;
      yield Buffer.from('b,2\n');
    }

    const result = csvcutStream(['-c', 'name'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: input,
    });
    const iterator = result.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();

    expect(Buffer.from(first.value as CliChunk).toString('utf8')).toContain('name');
    releaseInput();

    const remaining: Buffer[] = [];
    for (;;) {
      const next = await iterator.next();
      if (next.done) {
        break;
      }
      remaining.push(Buffer.from(next.value));
    }
    expect(Buffer.concat(remaining).toString('utf8')).toContain('a');
    await expect(result.exitCode).resolves.toBe(0);
  });
});

describe('csvformatStream', () => {
  it('quotes empty fields in quote-all mode', async () => {
    const result = await collectCliStreamResult(
      csvformatStream(['-U', '1'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'a,b\n,\n1,\n',
      }),
    );

    expect(result.stdout).toBe('"a","b"\n"",""\n"1",""\n');
  });

  it('reformats records before stdin ends', async () => {
    let releaseInput!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('name,value\na,1\n');
      await blocked;
      yield Buffer.from('b,2\n');
    }

    const result = csvformatStream(['-D', '|'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: input,
    });
    const iterator = result.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();

    expect(Buffer.from(first.value as CliChunk).toString('utf8')).toContain('name|value');
    releaseInput();
    await iterator.return?.();
  });

  it.each([
    { name: 'normal output', args: ['-P', ','], stdin: 'a,b\n1,2\n', stdout: '' },
    { name: 'empty input', args: ['-P', ','], stdin: '', stdout: '' },
    { name: 'BOM output', args: ['--add-bom', '-P', ','], stdin: 'a,b\n', stdout: '\uFEFF' },
  ])(
    'rejects an invalid writer dialect before streaming $name',
    async ({ args, stdin, stdout }) => {
      await expect(
        collectCliStreamResult(
          csvformatStream(args, {
            cwd: process.cwd(),
            env: {},
            stdin,
          }),
        ),
      ).resolves.toEqual({
        exitCode: 1,
        stdout,
        stderr: 'ValueError: bad delimiter or escapechar value\n',
      });
    },
  );
});

describe('csvgrepStream', () => {
  it('emits matching records before stdin ends', async () => {
    let releaseInput!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('name,value\na,1\n');
      await blocked;
      yield Buffer.from('b,2\n');
    }

    const result = csvgrepStream(['-c', 'name', '-m', 'a'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: input,
    });
    const iterator = result.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();

    expect(Buffer.from(first.value as CliChunk).toString('utf8')).toContain('name,value');
    releaseInput();
    await iterator.return?.();
  });
});

describe('csvstackStream', () => {
  it('emits records before stdin ends', async () => {
    let releaseInput!: () => void;
    const blocked = new Promise<void>((resolve) => {
      releaseInput = resolve;
    });
    async function* input(): AsyncIterable<Uint8Array> {
      yield Buffer.from('name,value\na,1\n');
      await blocked;
      yield Buffer.from('b,2\n');
    }

    const result = csvstackStream([], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: input,
    });
    const iterator = result.stdout[Symbol.asyncIterator]();
    const first = await iterator.next();

    expect(Buffer.from(first.value as CliChunk).toString('utf8')).toContain('name,value');
    releaseInput();
    await iterator.return?.();
  });
});
