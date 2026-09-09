import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  importWorkflowDatabase,
  prepareQueryConfiguration,
  prepareWorkflowConfiguration,
} from '@cli/commands/csvsql-script/configuration';
import {
  executionManifest,
  publishExecutionManifest,
  stageStreamingQueryOutput,
  stageWorkflowResults,
} from '@cli/commands/csvsql-script/database';
import { deferred, scriptWorkflowErrors } from '@cli/commands/csvsql-script/helpers';
import { asErrorMessage } from '@cli/errors';
import type { InputManifestCommandOptions } from '@cli/input-manifest-options';
import { discardAtomicOutput, publishAtomicOutput, type StagedAtomicOutput } from '@cli/output';
import { withPrestartCancellation } from '@cli/prestart-cancellation';
import type { CliChunk, CliContext, CliStreamResult } from '@cli/run';
import type { SchemaCommandOptions } from '@cli/schema-options';
import { publishSqlResultSet } from '@cli/sql-result-publication';
import type { SqlWorkflowOptions } from '@cli/sql-workflow-options';
import type {
  QueryConfiguration,
  SqliteDatabaseCompat,
  StagedResult,
  WorkflowCompletion,
  WorkflowConfiguration,
  WorkflowCounters,
  WorkflowStatus,
} from '@csv-types/csvsql-script';

/**
 * Runs a multi-result SQLite script with staged atomic publication and manifest output.
 *
 * @param {SqlWorkflowOptions} workflow - Script, result naming, and publication options.
 * @param {SchemaCommandOptions} schemaOptions - Schema validation and invalid-record policy.
 * @param {InputManifestCommandOptions} manifestOptions - Input source manifest options.
 * @param {CliContext} context - Working directory, inputs, and output policy.
 * @returns {CliStreamResult} Lazy result publication, diagnostics, and eventual status.
 */
export const runCsvsqlScript = (
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
): CliStreamResult => {
  const completion = deferred<WorkflowCompletion>();
  return {
    exitCode: completion.promise.then(({ exitCode }) => exitCode),
    stdout: withPrestartCancellation(
      scriptWorkflowOutput(workflow, schemaOptions, manifestOptions, context, completion.resolve),
      (error) => {
        completion.resolve({
          exitCode: 1,
          counters: { read: 0, accepted: 0, rejected: 0 },
          error: asErrorMessage(error),
        });
      },
    ),
    stderr: scriptWorkflowErrors(completion.promise),
  };
};

/**
 * Runs one local query through a bounded-memory schema-aware import pipeline.
 *
 * @param {SqlWorkflowOptions} workflow - Query-file and publication options.
 * @param {SchemaCommandOptions} schemaOptions - Schema validation and invalid-record policy.
 * @param {InputManifestCommandOptions} manifestOptions - Input source manifest options.
 * @param {CliContext} context - Working directory, inputs, and output policy.
 * @returns {CliStreamResult} Lazy CSV, diagnostics, and eventual status.
 */
export const runCsvsqlStreamingQuery = (
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
): CliStreamResult => {
  const completion = deferred<WorkflowCompletion>();
  return {
    exitCode: completion.promise.then(({ exitCode }) => exitCode),
    stdout: withPrestartCancellation(
      queryWorkflowOutput(workflow, schemaOptions, manifestOptions, context, completion.resolve),
      (error) => {
        completion.resolve({
          exitCode: 1,
          counters: { read: 0, accepted: 0, rejected: 0 },
          error: asErrorMessage(error),
        });
      },
    ),
    stderr: scriptWorkflowErrors(completion.promise),
  };
};

async function* scriptWorkflowOutput(
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
  complete: (value: WorkflowCompletion) => void,
): AsyncGenerator<CliChunk, void> {
  const counters: WorkflowCounters = { read: 0, accepted: 0, rejected: 0 };
  let temporaryDirectory: string | undefined;
  let database: SqliteDatabaseCompat | undefined;
  let configuration: WorkflowConfiguration | undefined;
  const publication: ScriptPublicationState = { stagedResults: [] };
  try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'simple-csv-sql-'));
    configuration = await prepareWorkflowConfiguration(
      workflow,
      schemaOptions,
      manifestOptions,
      context,
      temporaryDirectory,
    );
    database = await importWorkflowDatabase(
      join(temporaryDirectory, 'workflow.sqlite'),
      configuration,
      schemaOptions,
      context,
      counters,
    );
    const outcome = await finishScriptWorkflow(
      database,
      configuration,
      counters,
      schemaOptions,
      publication,
    );
    database.close();
    database = undefined;
    yield* publishedStdoutResult(publication.stdoutResult);
    complete({ exitCode: outcome.exitCode, counters, manifestFallback: outcome.manifestFallback });
  } catch (error) {
    complete(
      await failedScriptWorkflow(error, database, configuration, workflow, counters, publication),
    );
  } finally {
    if (temporaryDirectory)
      await rm(temporaryDirectory, { recursive: true }).catch(() => undefined);
    complete({ exitCode: 1, counters, error: 'CSV output cancelled' });
  }
}

type ScriptPublicationState = { stagedResults: StagedResult[]; stdoutResult?: StagedResult };

const finishScriptWorkflow = async (
  database: SqliteDatabaseCompat,
  configuration: WorkflowConfiguration,
  counters: WorkflowCounters,
  schemaOptions: SchemaCommandOptions,
  publication: ScriptPublicationState,
): Promise<{ exitCode: number; manifestFallback?: string }> => {
  const stagedRejects = configuration.rejectWriter
    ? await configuration.rejectWriter.finish()
    : undefined;
  database.exec(configuration.script);
  publication.stagedResults = await stageWorkflowResults(database, configuration.resultTargets);
  if (stagedRejects) await publishAtomicOutput(stagedRejects);
  const publishFailed = await publishSqlResultSet(publication.stagedResults);
  publication.stdoutResult = publication.stagedResults.find(({ stdout }) => stdout);
  const status = workflowCompletionStatus(publishFailed, counters);
  const entries = publication.stagedResults.map(({ entry }) => entry);
  let manifestFallback = await publishExecutionManifest(
    configuration.executionManifestTarget,
    executionManifest(status, counters, entries),
  );
  if (manifestFallback && status !== 'publish_failed')
    manifestFallback = executionManifest(
      'publish_failed',
      counters,
      entries,
      'execution manifest could not be published',
    );
  const exitCode =
    publishFailed || manifestFallback
      ? 1
      : counters.rejected > 0 && !schemaOptions.allowInvalid
        ? 3
        : 0;
  return { exitCode, manifestFallback };
};

const workflowCompletionStatus = (
  publishFailed: boolean,
  counters: WorkflowCounters,
): WorkflowStatus => {
  if (publishFailed) return 'publish_failed';
  return counters.rejected > 0 ? 'completed_with_rejects' : 'complete';
};

async function* publishedStdoutResult(result: StagedResult | undefined): AsyncIterable<CliChunk> {
  if (result?.entry.status !== 'published') return;
  try {
    for await (const chunk of createReadStream(result.staged.temporaryPath)) yield chunk;
  } finally {
    await discardAtomicOutput(result.staged);
  }
}

const failedScriptWorkflow = async (
  error: unknown,
  database: SqliteDatabaseCompat | undefined,
  configuration: WorkflowConfiguration | undefined,
  workflow: SqlWorkflowOptions,
  counters: WorkflowCounters,
  publication: ScriptPublicationState,
): Promise<WorkflowCompletion> => {
  try {
    database?.exec('ROLLBACK');
  } catch {
    // Ignore rollback errors so they do not mask the initiating error.
  }
  database?.close();
  await configuration?.rejectWriter?.discard().catch(() => undefined);
  await Promise.all(publication.stagedResults.map(({ staged }) => discardAtomicOutput(staged)));
  const message = asErrorMessage(error);
  const manifestFallback = configuration
    ? await failedExecutionManifest(configuration, workflow, counters, message)
    : undefined;
  return { exitCode: 1, counters, error: message, manifestFallback };
};

const failedExecutionManifest = async (
  configuration: WorkflowConfiguration,
  workflow: SqlWorkflowOptions,
  counters: WorkflowCounters,
  message: string,
): Promise<string | undefined> => {
  const entries = workflow.results.map((result) => ({
    name: result.name,
    path: result.path,
    bytes: 0,
    sha256: '',
    status: 'not_published' as const,
  }));
  const manifest = executionManifest('failed', counters, entries, message);
  return publishExecutionManifest(configuration.executionManifestTarget, manifest).catch(
    () => manifest,
  );
};

async function* queryWorkflowOutput(
  workflow: SqlWorkflowOptions,
  schemaOptions: SchemaCommandOptions,
  manifestOptions: InputManifestCommandOptions,
  context: CliContext,
  complete: (value: WorkflowCompletion) => void,
): AsyncGenerator<CliChunk, void> {
  const counters: WorkflowCounters = { read: 0, accepted: 0, rejected: 0 };
  let temporaryDirectory: string | undefined;
  let database: SqliteDatabaseCompat | undefined;
  let configuration: QueryConfiguration | undefined;
  let stagedOutput: StagedAtomicOutput | undefined;
  try {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'simple-csv-sql-'));
    configuration = await prepareQueryConfiguration(
      workflow,
      schemaOptions,
      manifestOptions,
      context,
      temporaryDirectory,
    );
    database = await importWorkflowDatabase(
      join(temporaryDirectory, 'query.sqlite'),
      configuration,
      schemaOptions,
      context,
      counters,
    );
    stagedOutput = await stageStreamingQueryOutput(
      database,
      configuration.queries,
      configuration.args,
      join(temporaryDirectory, 'query-result.csv'),
    );
    database.close();
    database = undefined;

    if (configuration.rejectWriter) {
      await publishAtomicOutput(await configuration.rejectWriter.finish());
    }
    try {
      for await (const chunk of createReadStream(stagedOutput.temporaryPath)) yield chunk;
    } finally {
      await discardAtomicOutput(stagedOutput);
      stagedOutput = undefined;
    }
    complete({
      exitCode: counters.rejected > 0 && !schemaOptions.allowInvalid ? 3 : 0,
      counters,
      reportRecords: schemaOptions.active || manifestOptions.active,
    });
  } catch (error) {
    try {
      database?.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors so they do not mask the initiating error.
    }
    database?.close();
    await configuration?.rejectWriter?.discard().catch(() => undefined);
    if (stagedOutput) await discardAtomicOutput(stagedOutput).catch(() => undefined);
    complete({
      exitCode: 1,
      counters,
      error: asErrorMessage(error),
      reportRecords: schemaOptions.active || manifestOptions.active,
    });
  } finally {
    if (temporaryDirectory)
      await rm(temporaryDirectory, { recursive: true }).catch(() => undefined);
    complete({ exitCode: 1, counters, error: 'CSV output cancelled' });
  }
}
