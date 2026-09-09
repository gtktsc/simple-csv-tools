import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { runCsvsqlScript, runCsvsqlStreamingQuery } from '@cli/commands/csvsql-script';
import { csvstackSchemaStream } from '@cli/commands/csvstack/schema';
import type { CliContext, CliStreamResult } from '@cli/run';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true })));
});

const schema = {
  argv: [],
  active: true,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'collect' as const,
  rejects: 'rejects.jsonl',
  allowInvalid: false,
};
const manifest = { argv: [], active: false, metadata: [] };
const workflow = { argv: [], active: true, script: 'missing.sql', results: [] };
const commands: Array<[string, (context: CliContext) => CliStreamResult]> = [
  ['schema stack', (context) => csvstackSchemaStream(schema, manifest, { argv: [] }, context)],
  ['SQL script', (context) => runCsvsqlScript(workflow, schema, manifest, context)],
  ['SQL query', (context) => runCsvsqlStreamingQuery(workflow, schema, manifest, context)],
];

describe.each(commands)('%s prestart cancellation', (_name, command) => {
  it.each(['return', 'throw'] as const)(
    '%s settles completion without opening resources',
    async (operation) => {
      const cwd = await mkdtemp(join(tmpdir(), 'csv-prestart-'));
      directories.push(cwd);
      const readStdinStream = vi.fn(() => {
        throw new Error('input must stay unopened');
      });
      const result = command({ cwd, env: {}, readStdinStream });
      const completed = vi.fn();
      void Promise.resolve(result.exitCode).then(completed);
      const iterator = result.stdout[Symbol.asyncIterator]();
      const failure = new Error('consumer stopped before reading');
      if (operation === 'throw') await expect(iterator.throw?.(failure)).rejects.toBe(failure);
      else await iterator.return?.();
      await setImmediate();

      expect(completed).toHaveBeenCalledWith(1);
      let stderr = '';
      for await (const chunk of result.stderr) stderr += String(chunk);
      expect(stderr).toContain(operation === 'throw' ? failure.message : 'CSV output cancelled');
      expect(stderr).toContain('records: read=0 accepted=0 rejected=0');
      await iterator.return?.();
      expect(await iterator.next()).toEqual({ done: true, value: undefined });
      expect(readStdinStream).not.toHaveBeenCalled();
      expect(await readdir(cwd)).toEqual([]);
    },
  );
});

it('preserves a consumer error and cleans rejects after schema output starts', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'csv-started-'));
  directories.push(cwd);
  const result = csvstackSchemaStream(
    schema,
    { ...manifest, argv: ['--add-bom', '-d', ','] },
    { argv: [] },
    { cwd, env: {}, stdin: 'name\nAda\n' },
  );
  const iterator = result.stdout[Symbol.asyncIterator]();
  expect(await iterator.next()).toEqual({ done: false, value: '\uFEFF' });
  await iterator.throw?.(new Error('consumer failed after BOM'));
  expect(await result.exitCode).toBe(1);
  let stderr = '';
  for await (const chunk of result.stderr) stderr += String(chunk);
  expect(stderr).toContain('consumer failed after BOM');
  expect(stderr).not.toContain('CSV output cancelled');
  expect(await readdir(cwd)).toEqual([]);
});
