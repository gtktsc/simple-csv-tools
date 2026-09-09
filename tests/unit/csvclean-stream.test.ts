import { describe, expect, it } from 'vitest';

import { csvclean, csvcleanStream } from '@cli/commands/csvclean';
import { type CliChunk, collectCliStreamResult } from '@cli/run';

import { runCommand } from '../helpers/run-command.js';

const expectStreamMatchesBuffered = async (argv: string[], stdin: string): Promise<void> => {
  const context = { cwd: process.cwd(), env: {}, stdin };
  const [buffered, streamed] = await Promise.all([
    runCommand(csvclean, argv, context),
    collectCliStreamResult(csvcleanStream(argv, context)),
  ]);
  expect(streamed).toEqual(buffered);
};

const collectText = async (chunks: AsyncIterable<CliChunk>): Promise<string> => {
  const buffers: Buffer[] = [];
  for await (const chunk of chunks) {
    buffers.push(Buffer.from(chunk));
  }
  return Buffer.concat(buffers).toString('utf8');
};

const settlesWithin = async <T>(promise: Promise<T>): Promise<T> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('stream did not settle'));
    }, 1_000);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

describe('csvcleanStream', () => {
  it('closes input and settles status when both consumers stop', async () => {
    let stopped = false;
    let inputClosed = false;
    const result = csvcleanStream(['-d', ',', '--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: () =>
        (async function* () {
          try {
            yield Buffer.from('a,b\n');
            while (!stopped) {
              yield Buffer.from('1\n'.repeat(100));
              await new Promise((resolve) => {
                setImmediate(resolve);
              });
            }
          } finally {
            inputClosed = true;
          }
        })(),
    });
    const stdout = result.stdout[Symbol.asyncIterator]();
    const stderr = result.stderr[Symbol.asyncIterator]();
    try {
      await Promise.all([stdout.next(), stderr.next()]);
      await Promise.all([stdout.return?.(), stderr.return?.()]);

      await settlesWithin(Promise.resolve(result.exitCode));
      expect(inputClosed).toBe(true);
    } finally {
      stopped = true;
      await Promise.resolve(result.exitCode);
    }
  });

  it.each([
    ['clean', ['--length-mismatch'], 'a,b\n1,2\n'],
    ['ragged', ['--length-mismatch', '-l'], 'a,b\n1\n2,3\n'],
    ['fill', ['--length-mismatch', '--fill-short-rows', '--fillvalue', 'x'], 'a,b\n1\n'],
    ['empty input', ['--length-mismatch'], ''],
    ['default fill value', ['--fill-short-rows'], 'a,b\n1\n'],
    ['normalized header', ['--header-normalize-space'], '  a  , b   c \n1,2\n'],
    [
      'labeled errors, omitted rows, and BOM',
      ['--length-mismatch', '--omit-error-rows', '--label', 'source', '--add-bom'],
      'a,b\n1\n2,3\n4,5,6\n',
    ],
    ['explicit stdin label', ['--length-mismatch', '--label', '-', '-'], 'a,b\n1\n'],
    ['UTF-8 encoding', ['--length-mismatch', '--encoding', 'UTF8'], 'a,b\n1,2\n'],
    ['option boundary', ['--length-mismatch', '--', '-'], 'a,b\n1,2\n'],
    ['ignored headerless mode', ['--length-mismatch', '--no-header-row'], 'a,b\n1,2\n'],
    ['multiline header line number', ['--length-mismatch'], 'a,"b\nc"\n1,2,3\n'],
    ['bare CR inside a quoted stdin field', ['--length-mismatch'], 'a,b\n"x\ry",z\n'],
    ['CRLF inside a quoted stdin field', ['--length-mismatch'], 'a,b\n"x\r\ny",z\n'],
  ])('matches buffered %s output', async (_name, argv, stdin) => {
    await expectStreamMatchesBuffered(argv, stdin);
  });

  it.each([
    ['no checks', [], 'a,b\n1,2\n'],
    [
      'mutually exclusive fixes',
      ['--join-short-rows', '--fill-short-rows', '--add-bom'],
      'a,b\n1,2\n',
    ],
    ['empty-column check', ['--empty-columns'], 'a,b\n1,2\n'],
    ['all checks', ['--enable-all-checks'], 'a,b\n1,2\n'],
    ['row joining', ['--join-short-rows'], 'a,b,c\n1,cat\ndog,c\n'],
    ['non-streaming encoding', ['--length-mismatch', '--encoding', 'latin1'], 'a,b\n1,2\n'],
    ['non-streaming quote mode', ['--length-mismatch', '--quoting', '2'], '"a","b"\n1,2\n'],
    ['skip-initial-space', ['--length-mismatch', '--skipinitialspace'], 'a, b\n1, 2\n'],
  ])('delegates buffered %s behavior exactly', async (_name, argv, stdin) => {
    await expectStreamMatchesBuffered(argv, stdin);
  });

  it('propagates CSV parser failures through the streaming result', async () => {
    const result = csvcleanStream(['--length-mismatch', '--maxfieldsize', '1'], {
      cwd: process.cwd(),
      env: {},
      stdin: 'wide,b\n1,2\n',
    });

    await expect(collectCliStreamResult(result)).rejects.toThrow(
      'field longer than the maximum length of 1 characters',
    );
  });

  it('absorbs pending-channel rejection when the input stream fails', async () => {
    const failure = new Error('input stream failed');
    const result = csvcleanStream(['--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      readStdinStream: () =>
        (async function* () {
          yield Buffer.from('a,b\n1,2\n');
          throw failure;
        })(),
    });

    await expect(collectText(result.stderr)).rejects.toBe(failure);
    await expect(Promise.resolve(result.exitCode)).rejects.toBe(failure);
  });

  it('uses the last repeated scalar option in the buffered path', async () => {
    const context = { cwd: process.cwd(), env: {}, stdin: 'a,b,c\n1,cat\ndog,c\n' };
    const joined = await runCommand(
      csvclean,
      ['--join-short-rows', '--separator', 'BAD', '--separator', 'GOOD'],
      context,
    );
    const filled = await runCommand(
      csvclean,
      ['--empty-columns', '--fill-short-rows', '--fillvalue', 'BAD', '--fillvalue', 'GOOD'],
      { ...context, stdin: 'a,b\n1\n' },
    );
    const labeled = await runCommand(
      csvclean,
      ['--length-mismatch', '--label', 'bad', '--label', 'good'],
      { ...context, stdin: 'a,b\n1,2,3\n' },
    );
    const decoded = await runCommand(
      csvclean,
      ['--empty-columns', '--encoding', 'utf8', '--encoding', 'latin1'],
      {
        cwd: process.cwd(),
        env: {},
        stdinBuffer: Buffer.from('a,b\nAndr\xe9,1\n', 'latin1'),
      },
    );

    expect(joined.stdout).toContain('catGOODdog');
    expect(filled.stdout).toBe('a,b\n1,GOOD\n');
    expect(labeled.stderr).toContain('good,1,');
    expect(labeled.stderr).not.toContain('bad,good');
    expect(decoded.stdout).toBe('a,b\nAndr\xe9,1\n');
  });

  it('preserves the join-and-length-mismatch list removal failure contract', async () => {
    await expect(
      runCommand(csvclean, ['--join-short-rows', '--length-mismatch'], {
        cwd: process.cwd(),
        env: {},
        stdin: 'a,b,c\n1,cat\ndog,c\n',
      }),
    ).resolves.toEqual({
      exitCode: 1,
      stdout: 'a,b,c\n1,cat\n',
      stderr: 'ValueError: list.remove(x): x not in list\n',
    });
  });

  it('uses the last repeated scalar option in the streaming path', async () => {
    const result = await collectCliStreamResult(
      csvcleanStream(
        [
          '--length-mismatch',
          '--fill-short-rows',
          '--fillvalue',
          'BAD',
          '--fillvalue',
          'GOOD',
          '--label',
          'bad',
          '--label',
          'good',
          '--encoding',
          'latin1',
          '--encoding',
          'utf8',
        ],
        {
          cwd: process.cwd(),
          env: {},
          stdin: 'a,b\n1\n2,3,4\n',
        },
      ),
    );

    expect(result).toEqual({
      exitCode: 1,
      stdout: 'a,b\n1,GOOD\n2,3,4\n',
      stderr: 'label,line_number,msg,a,b\ngood,2,"Expected 2 columns, found 3 columns",2,3,4\n',
    });
  });

  it('uses the last repeated quote mode when selecting the buffered path', async () => {
    const result = csvcleanStream(['--length-mismatch', '--quoting', '0', '--quoting', '2'], {
      cwd: process.cwd(),
      env: {},
      stdin: '"a","b"\n1,2\n3,nope\n',
    });
    let partialStdout = '';
    const stdout = (async (): Promise<void> => {
      for await (const chunk of result.stdout) {
        partialStdout += Buffer.from(chunk).toString('utf8');
      }
    })();

    await expect(
      Promise.all([stdout, collectText(result.stderr), Promise.resolve(result.exitCode)]),
    ).rejects.toThrow('could not convert string to float');
    expect(partialStdout).toBe('');
  });

  it('completes stdout and exit code without consuming stderr despite more than 16 error records', async () => {
    const rows = Array.from({ length: 24 }, (_value, index) => String(index + 1));
    const result = csvcleanStream(['--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      stdin: `a,b\n${rows.join('\n')}\n`,
    });

    const stdout = await settlesWithin(collectText(result.stdout));
    await expect(settlesWithin(Promise.resolve(result.exitCode))).resolves.toBe(1);

    expect(stdout).toBe(`a,b\n${rows.join('\n')}\n`);
    const stderr = await settlesWithin(collectText(result.stderr));
    expect(stderr.match(/Expected 2 columns/g)).toHaveLength(24);
  });

  it('completes stderr and exit code without consuming stdout despite more than 16 output records', async () => {
    const rows = Array.from({ length: 24 }, (_value, index) => `${index + 1},ok`);
    const result = csvcleanStream(['--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      stdin: `a,b\n${rows.join('\n')}\n`,
    });

    await expect(settlesWithin(collectText(result.stderr))).resolves.toBe('');
    await expect(settlesWithin(Promise.resolve(result.exitCode))).resolves.toBe(0);

    const stdout = await settlesWithin(collectText(result.stdout));
    expect(stdout).toBe(`a,b\n${rows.join('\n')}\n`);
  });

  it('completes stderr and exit code after the stdout consumer reads one chunk then stops', async () => {
    const rows = Array.from(
      { length: 48 },
      (_value, index) => `${index + 1}-${'x'.repeat(32_768)}`,
    );
    const result = csvcleanStream(['--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      stdin: `a,b\n${rows.join('\n')}\n`,
    });

    for await (const chunk of result.stdout) {
      expect(Buffer.from(chunk).byteLength).toBeGreaterThan(0);
      break;
    }

    const stderr = await settlesWithin(collectText(result.stderr));
    await expect(settlesWithin(Promise.resolve(result.exitCode))).resolves.toBe(1);
    expect(stderr.match(/Expected 2 columns/g)).toHaveLength(48);
  });

  it('completes stdout and exit code after the stderr consumer reads one chunk then stops', async () => {
    const rows = Array.from(
      { length: 48 },
      (_value, index) => `${index + 1}-${'x'.repeat(32_768)}`,
    );
    const result = csvcleanStream(['--length-mismatch'], {
      cwd: process.cwd(),
      env: {},
      stdin: `a,b\n${rows.join('\n')}\n`,
    });

    for await (const chunk of result.stderr) {
      expect(Buffer.from(chunk).byteLength).toBeGreaterThan(0);
      break;
    }

    const stdout = await settlesWithin(collectText(result.stdout));
    await expect(settlesWithin(Promise.resolve(result.exitCode))).resolves.toBe(1);
    expect(stdout).toBe(`a,b\n${rows.join('\n')}\n`);
  });

  it.each([
    ['stderr', 'stdout'],
    ['stdout', 'stderr'],
  ] as const)(
    'bounds never-attached %s replay while %s completes',
    async (lateName, activeName) => {
      const rows = Array.from({ length: 80 }, (_value, index) => String(index + 1));
      const result = csvcleanStream(['--length-mismatch'], {
        cwd: process.cwd(),
        env: {},
        stdin: `a,b\n${rows.join('\n')}\n`,
      });

      await settlesWithin(collectText(result[activeName]));
      await expect(settlesWithin(Promise.resolve(result.exitCode))).resolves.toBe(1);
      await expect(settlesWithin(collectText(result[lateName]))).rejects.toThrow(
        `simple-csv-clean ${lateName} replay buffer filled before consumption`,
      );
    },
  );
});
