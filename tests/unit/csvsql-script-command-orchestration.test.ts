import { afterEach, describe, expect, it, vi } from 'vitest';

import { collectCliStreamResult } from '@cli/run';

const stagedResult = {
  stdout: true,
  entry: { name: 'result', path: '-', bytes: 4, sha256: 'hash', status: 'published' },
  staged: { path: '/tmp/result.csv', temporaryPath: '/tmp/staged.csv', force: true },
};

afterEach(() => {
  vi.resetModules();
  vi.doUnmock('node:fs');
  vi.doUnmock('node:fs/promises');
  vi.doUnmock('@cli/output');
  vi.doUnmock('@cli/sql-result-publication');
  vi.doUnmock('@cli/commands/csvsql-script/configuration');
  vi.doUnmock('@cli/commands/csvsql-script/database');
});

const installCommonMocks = (options: {
  publishFailed?: boolean;
  manifestFallback?: string;
  publicationError?: Error;
  closeError?: Error;
  temporaryDirectoryError?: Error;
}) => {
  const rejectWriter = {
    finish: vi.fn().mockResolvedValue({
      path: '/tmp/rejects.jsonl',
      temporaryPath: '/tmp/rejects-staged.jsonl',
      force: true,
    }),
    discard: vi.fn().mockRejectedValue(new Error('reject cleanup failed')),
  };
  let closeFailed = false;
  const database = {
    close: vi.fn(() => {
      if (options.closeError && !closeFailed) {
        closeFailed = true;
        throw options.closeError;
      }
    }),
    exec: vi.fn(),
    prepare: vi.fn(),
  };
  const publishAtomicOutput = vi.fn().mockResolvedValue(undefined);
  const discardAtomicOutput = vi.fn().mockResolvedValue(undefined);
  const publishSqlResultSet = options.publicationError
    ? vi.fn().mockRejectedValue(options.publicationError)
    : vi.fn().mockResolvedValue(options.publishFailed ?? false);
  const publishExecutionManifest = vi.fn().mockResolvedValue(options.manifestFallback);

  const createTemporaryDirectory = options.temporaryDirectoryError
    ? vi.fn().mockRejectedValue(options.temporaryDirectoryError)
    : vi.fn().mockResolvedValue('/tmp/simple-csv-sql-test');
  const removeTemporaryDirectory = vi.fn().mockRejectedValue(new Error('temporary cleanup failed'));
  vi.doMock('node:fs/promises', () => ({
    mkdtemp: createTemporaryDirectory,
    rm: removeTemporaryDirectory,
  }));
  vi.doMock('node:fs', () => ({
    createReadStream: vi.fn(() =>
      (async function* () {
        yield Buffer.from('ok\n');
      })(),
    ),
  }));
  vi.doMock('@cli/output', () => ({
    publishAtomicOutput,
    discardAtomicOutput,
  }));
  vi.doMock('@cli/sql-result-publication', () => ({ publishSqlResultSet }));
  vi.doMock('@cli/commands/csvsql-script/configuration', () => ({
    prepareWorkflowConfiguration: vi.fn().mockResolvedValue({
      script: 'SELECT 1',
      resultTargets: [],
      executionManifestTarget: { path: '/tmp/execution.json' },
      rejectWriter,
    }),
    prepareQueryConfiguration: vi.fn().mockResolvedValue({
      queries: ['SELECT 1'],
      args: { addBom: false },
      rejectWriter,
    }),
    importWorkflowDatabase: vi.fn().mockResolvedValue(database),
  }));
  vi.doMock('@cli/commands/csvsql-script/database', () => ({
    stageWorkflowResults: vi.fn().mockResolvedValue([stagedResult]),
    stageStreamingQueryOutput: vi.fn().mockResolvedValue(stagedResult.staged),
    executionManifest: vi.fn((status: string) => `${JSON.stringify({ status })}\n`),
    publishExecutionManifest,
  }));

  return {
    createTemporaryDirectory,
    removeTemporaryDirectory,
    database,
    discardAtomicOutput,
    publishAtomicOutput,
    publishExecutionManifest,
    publishSqlResultSet,
    rejectWriter,
  };
};

const workflow = {
  argv: [],
  active: true,
  results: [{ name: 'result', path: '-' }],
};
const schemaOptions = {
  argv: [],
  active: false,
  strictSchema: false,
  inferSchema: false,
  onInvalid: 'fail' as const,
  allowInvalid: false,
};
const manifestOptions = { argv: [], active: false, metadata: [] };
const context = { cwd: '/tmp', env: {} };

describe('csvsql script command orchestration', () => {
  it.each(['runCsvsqlScript', 'runCsvsqlStreamingQuery'] as const)(
    '%s preserves temporary-directory allocation errors without attempting cleanup',
    async (name) => {
      const failure = new Error('temporary directory unavailable');
      const boundaries = installCommonMocks({ temporaryDirectoryError: failure });
      const commands = await import('@cli/commands/csvsql-script/command');

      const result = await collectCliStreamResult(
        commands[name](workflow, schemaOptions, manifestOptions, context),
      );

      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(failure.message);
      expect(result.stderr).not.toContain('CSV output cancelled');
      expect(boundaries.createTemporaryDirectory).toHaveBeenCalledOnce();
      expect(boundaries.removeTemporaryDirectory).not.toHaveBeenCalled();
      expect(boundaries.database.close).not.toHaveBeenCalled();
      expect(boundaries.rejectWriter.discard).not.toHaveBeenCalled();
    },
  );

  it.each(['runCsvsqlScript', 'runCsvsqlStreamingQuery'] as const)(
    '%s settles completion after the output consumer stops',
    async (name) => {
      const boundaries = installCommonMocks({});
      const commands = await import('@cli/commands/csvsql-script/command');
      const result = commands[name](workflow, schemaOptions, manifestOptions, context);
      const completed = vi.fn();
      void Promise.resolve(result.exitCode).then(completed);
      const iterator = result.stdout[Symbol.asyncIterator]();
      expect((await iterator.next()).done).toBe(false);
      await iterator.return?.();
      await Promise.resolve();

      expect(completed).toHaveBeenCalledWith(1);
      expect(boundaries.discardAtomicOutput).toHaveBeenCalledWith(stagedResult.staged);
    },
  );

  it('publishes rejects and converts manifest publication failure into failed status', async () => {
    const boundaries = installCommonMocks({ manifestFallback: 'manifest fallback\n' });
    const { runCsvsqlScript } = await import('@cli/commands/csvsql-script/command');

    const result = await collectCliStreamResult(
      runCsvsqlScript(workflow, schemaOptions, manifestOptions, context),
    );

    expect(result).toMatchObject({ exitCode: 1, stdout: 'ok\n' });
    expect(result.stderr).toContain('publish_failed');
    expect(boundaries.rejectWriter.finish).toHaveBeenCalledOnce();
    expect(boundaries.publishAtomicOutput).toHaveBeenCalledOnce();
  });

  it('marks result publication failure and cleans staged results after later failure', async () => {
    const published = installCommonMocks({ publishFailed: true });
    let module = await import('@cli/commands/csvsql-script/command');
    await expect(
      collectCliStreamResult(
        module.runCsvsqlScript(workflow, schemaOptions, manifestOptions, context),
      ),
    ).resolves.toMatchObject({ exitCode: 1 });
    expect(published.publishSqlResultSet).toHaveBeenCalledOnce();

    vi.resetModules();
    const failed = installCommonMocks({ publicationError: new Error('publication crashed') });
    failed.publishExecutionManifest.mockRejectedValue(new Error('manifest failed'));
    module = await import('@cli/commands/csvsql-script/command');
    const result = await collectCliStreamResult(
      module.runCsvsqlScript(workflow, schemaOptions, manifestOptions, context),
    );
    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('publication crashed');
    expect(failed.rejectWriter.discard).toHaveBeenCalledOnce();
    expect(failed.discardAtomicOutput).toHaveBeenCalledWith(stagedResult.staged);
  });

  it('discards staged query output when database close fails', async () => {
    const boundaries = installCommonMocks({ closeError: new Error('close failed') });
    boundaries.discardAtomicOutput.mockRejectedValue(new Error('output cleanup failed'));
    const { runCsvsqlStreamingQuery } = await import('@cli/commands/csvsql-script/command');

    const result = await collectCliStreamResult(
      runCsvsqlStreamingQuery(workflow, schemaOptions, manifestOptions, context),
    );

    expect(result).toMatchObject({ exitCode: 1, stdout: '' });
    expect(result.stderr).toContain('close failed');
    expect(boundaries.rejectWriter.discard).toHaveBeenCalledOnce();
    expect(boundaries.discardAtomicOutput).toHaveBeenCalledWith(stagedResult.staged);
  });
});
