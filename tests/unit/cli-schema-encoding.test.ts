import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { csvsqlStream } from '@cli/commands/csvsql';
import { csvstackStream } from '@cli/commands/csvstack';
import { collectCliStreamResult, type StreamingCommandHandler } from '@cli/run';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const handlers: Array<[string, StreamingCommandHandler, string[]]> = [
  ['schema stack', csvstackStream, []],
  ['schema SQL', csvsqlStream, ['--tables', 'people', '--query', 'SELECT name FROM people']],
];

describe.each(handlers)('%s encoding', (_name, handler, argv) => {
  it.each(['file', 'stdin'])('decodes context encoding for %s', async (source) => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-schema-encoding-'));
    directories.push(directory);
    const schema = join(directory, 'schema.json');
    const path = join(directory, 'people.csv');
    const bytes = Buffer.from('name\né\n', 'latin1');
    await writeFile(schema, JSON.stringify({ name: { type: 'text' } }));
    await writeFile(path, bytes);
    const result = await collectCliStreamResult(
      await handler(
        [...argv, '--schema', schema, '-d', ',', ...(source === 'file' ? [path] : [])],
        { cwd: directory, env: { SIMPLE_CSV_TOOLS_ENCODING: 'latin1' }, stdinBuffer: bytes },
      ),
    );
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe('name\né\n');
  });

  it.each(['file', 'stdin'])('rejects invalid UTF-8 for %s', async (source) => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-schema-invalid-'));
    directories.push(directory);
    const schema = join(directory, 'schema.json');
    const path = join(directory, 'people.csv');
    const bytes = Buffer.concat([Buffer.from('name\n'), Buffer.from([0xff, 0x0a])]);
    await writeFile(schema, JSON.stringify({ name: { type: 'text' } }));
    await writeFile(path, bytes);
    const result = await collectCliStreamResult(
      await handler(
        [...argv, '--schema', schema, '-d', ',', ...(source === 'file' ? [path] : [])],
        { cwd: directory, env: {}, stdinBuffer: bytes },
      ),
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain('Your file is not "utf-8-sig" encoded.');
    expect(result.stdout).not.toContain('�');
  });
});
