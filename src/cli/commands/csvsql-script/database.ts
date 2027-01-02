import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { prepareSqliteQuery, sqliteOperationalErrorMessage } from '@adapters/sql/sqlite';
import { type CsvsqlArgs } from '@cli/commands/csvsql-args';
import {
  formatWorkflowCell,
  inferredCellText,
  isUnformattedTemporalColumn,
  logicalWorkflowRecord,
  quoteIdentifier,
  workflowBindValue,
  workflowInputRows,
  workflowRowShapeIssues,
  workflowSqliteType,
} from '@cli/commands/csvsql-script/helpers';
import { CliError } from '@cli/errors';
import { commonInferenceOptions } from '@cli/options';
import {
  type AtomicOutputTarget,
  discardAtomicOutput,
  publishAtomicOutput,
  stageAtomicOutput,
  type StagedAtomicOutput,
} from '@cli/output';
import type { SchemaCommandOptions } from '@cli/schema-options';
import type {
  ExecutionResultEntry,
  ImportConfiguration,
  OpenWorkflowInput,
  PreparedResultTarget,
  SqliteDatabaseCompat,
  StagedResult,
  WorkflowCounters,
  WorkflowStatus,
} from '@csv-types/csvsql-script';
import { stringifyCsvRecordStream } from '@services/parsing/csv-stream';
import { type ResolvedInputSchema, validateSchemaRecord } from '@services/schema/input-schema';

/**
 * Creates the workflow's SQLite table from a resolved input schema.
 *
 * @param {SqliteDatabaseCompat} database - Open temporary database.
 * @param {string} tableName - Logical import table name.
 * @param {ResolvedInputSchema} schema - Ordered column contract.
 * @returns {void}
 */
export const createWorkflowTable = (
  database: SqliteDatabaseCompat,
  tableName: string,
  schema: ResolvedInputSchema,
): void => {
  const columns = schema.headers.map(
    (header, index) => `${quoteIdentifier(header)} ${workflowSqliteType(schema.columns[index])}`,
  );
  database.exec(`CREATE TABLE ${quoteIdentifier(tableName)} (${columns.join(', ')});`);
};

/**
 * Validates and transactionally imports workflow rows into SQLite.
 * Applies the `fail`, `skip`, or atomic `collect` policy before commit.
 *
 * @param {SqliteDatabaseCompat} database - Open temporary database.
 * @param {string} tableName - Destination table name.
 * @param {readonly OpenWorkflowInput[]} inputs - Open source iterators.
 * @param {ResolvedInputSchema} schema - Resolved validation contract.
 * @param {readonly string[]} sourceHeaders - Unified physical source columns.
 * @param {ImportConfiguration} configuration - Metadata, parser, and reject writer state.
 * @param {SchemaCommandOptions} schemaOptions - Invalid-record policy.
 * @param {WorkflowCounters} counters - Mutable record totals.
 * @returns {Promise<void>}
 */
export const importWorkflowRows = async (
  database: SqliteDatabaseCompat,
  tableName: string,
  inputs: readonly OpenWorkflowInput[],
  schema: ResolvedInputSchema,
  sourceHeaders: readonly string[],
  configuration: ImportConfiguration,
  schemaOptions: SchemaCommandOptions,
  counters: WorkflowCounters,
): Promise<void> => {
  const placeholders = schema.headers.map(() => '?').join(', ');
  const insert = database.prepare(
    `INSERT INTO ${quoteIdentifier(tableName)} (${schema.headers.map(quoteIdentifier).join(', ')}) VALUES (${placeholders})`,
  );
  const inferenceOptions = commonInferenceOptions(configuration.args);
  // Default inference gives dates no schema format and accepts integers such as 1,000,
  // so these columns keep their source text until they are bound.
  const sourceText = schema.columns.map(
    (column) =>
      !schemaOptions.inferSchema &&
      (isUnformattedTemporalColumn(column) ||
        (Boolean(configuration.args.integers) && column.type === 'integer')),
  );
  const validationSchema: ResolvedInputSchema = {
    headers: schema.headers,
    columns: schema.columns.map((column, index) =>
      sourceText[index] ? { ...column, type: 'text' } : column,
    ),
  };
  database.exec('BEGIN');
  try {
    for (const input of inputs) {
      for await (const item of workflowInputRows(input)) {
        counters.read += 1;
        const raw = logicalWorkflowRecord(
          input,
          item.record,
          configuration.metadataHeaders,
          sourceHeaders,
        );
        const issues = workflowRowShapeIssues(item.record, input.headers);
        const validated = validateSchemaRecord(raw, validationSchema, inferenceOptions);
        issues.push(...validated.issues);
        if (issues.length > 0) {
          counters.rejected += 1;
          if (schemaOptions.onInvalid === 'collect') {
            const writer = configuration.rejectWriter;
            if (!writer) throw new Error('collect mode requires a rejects writer');
            await writer.write(
              `${JSON.stringify({
                source: input.source,
                line: item.line,
                values: raw,
                metadata: input.metadata,
                issues,
              })}\n`,
            );
          }
          if (schemaOptions.onInvalid === 'fail') {
            throw new Error(
              `${input.source}:${item.line}: invalid record: ${issues.map((issue) => `${issue.column}: ${issue.message}`).join('; ')}`,
            );
          }
          continue;
        }
        counters.accepted += 1;
        insert.run(
          ...validated.values.map((value, index) => {
            const column = schema.columns[index];
            const header = schema.headers[index];
            if (!column || header === undefined) throw new Error('resolved schema is inconsistent');
            const present =
              configuration.metadataHeaders.includes(header) || input.headers.includes(header);
            return workflowBindValue(
              sourceText[index] ? inferredCellText(value, column, inferenceOptions) : value,
              column,
              present,
            );
          }),
        );
      }
    }
    database.exec('COMMIT');
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
};

/**
 * Streams configured relations to private files while computing byte counts and hashes.
 *
 * Any staging failure discards all results already produced in this batch.
 *
 * @param {SqliteDatabaseCompat} database - Executed workflow database.
 * @param {readonly PreparedResultTarget[]} targets - Named relations and atomic targets.
 * @returns {Promise<StagedResult[]>} Staged files with manifest entries.
 */
export const stageWorkflowResults = async (
  database: SqliteDatabaseCompat,
  targets: readonly PreparedResultTarget[],
): Promise<StagedResult[]> => {
  const results: StagedResult[] = [];
  try {
    for (const target of targets) {
      const entry: ExecutionResultEntry = {
        name: target.name,
        path: target.path,
        bytes: 0,
        sha256: '',
        status: 'staged',
      };
      const hash = createHash('sha256');
      const output = measuredChunks(exportRelation(database, target.name), entry, hash);
      const staged = await stageAtomicOutput(target.target, output);
      entry.sha256 = hash.digest('hex');
      results.push({ ...target, staged, entry });
    }
    return results;
  } catch (error) {
    await Promise.all(results.map(({ staged }) => discardAtomicOutput(staged)));
    throw error;
  }
};

/**
 * Executes prerequisite statements and stages the final query as streamed CSV.
 *
 * @param {SqliteDatabaseCompat} database - Populated workflow database.
 * @param {readonly string[]} queries - Statements in execution order.
 * @param {CsvsqlArgs} args - BOM and query options.
 * @param {string} path - Private output path.
 * @returns {Promise<StagedAtomicOutput>} Completed staged result.
 */
export const stageStreamingQueryOutput = async (
  database: SqliteDatabaseCompat,
  queries: readonly string[],
  args: CsvsqlArgs,
  path: string,
): Promise<StagedAtomicOutput> => {
  const lastQuery = queries.at(-1);
  if (!lastQuery) throw new CliError('streaming query workflow requires a query');
  for (const query of queries.slice(0, -1)) {
    try {
      database.exec(query);
    } catch (error) {
      throw new CliError(sqliteOperationalErrorMessage(error, query), 1, { cause: error });
    }
  }
  return stageAtomicOutput(
    { path, force: true },
    exportQuery(database, lastQuery, Boolean(args.addBom)),
  );
};

async function* exportRelation(
  database: SqliteDatabaseCompat,
  name: string,
): AsyncIterable<string | Uint8Array> {
  const query = prepareSqliteQuery(database, `SELECT * FROM ${quoteIdentifier(name)}`, {
    stream: true,
  });
  try {
    async function* rows(): AsyncIterable<string[]> {
      yield query.columns.map(({ name: columnName }) => columnName);
      for await (const row of asyncIterable(query.rows)) yield row.map(formatWorkflowCell);
    }
    yield* stringifyCsvRecordStream(rows());
  } finally {
    query.close();
  }
}

async function* exportQuery(
  database: SqliteDatabaseCompat,
  queryText: string,
  addBom: boolean,
): AsyncIterable<string | Uint8Array> {
  let query: ReturnType<typeof prepareSqliteQuery> | undefined;
  try {
    query = prepareSqliteQuery(database, queryText, { stream: true });
    if (query.columns.length === 0) return;
    const prepared = query;
    async function* rows(): AsyncIterable<string[]> {
      yield prepared.columns.map(({ name }) => name);
      for await (const row of asyncIterable(prepared.rows)) yield row.map(formatWorkflowCell);
    }
    if (addBom) yield '\uFEFF';
    yield* stringifyCsvRecordStream(rows());
  } catch (error) {
    throw new CliError(sqliteOperationalErrorMessage(error, queryText), 1, { cause: error });
  } finally {
    query?.close();
  }
}

const asyncIterable = <T>(values: Iterable<T>): AsyncIterable<T> => ({
  [Symbol.asyncIterator]: () => {
    const iterator = values[Symbol.iterator]();
    return {
      next: () => {
        try {
          return Promise.resolve(iterator.next());
        } catch (error) {
          return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    };
  },
});

async function* measuredChunks(
  chunks: AsyncIterable<string | Uint8Array>,
  entry: ExecutionResultEntry,
  hash: ReturnType<typeof createHash>,
): AsyncIterable<string | Uint8Array> {
  for await (const chunk of chunks) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk);
    entry.bytes += buffer.byteLength;
    hash.update(buffer);
    yield chunk;
  }
}

/**
 * Serializes workflow status, counters, result hashes, and optional failure details.
 *
 * @param {WorkflowStatus} status - Final workflow state.
 * @param {WorkflowCounters} counters - Read, accepted, and rejected totals.
 * @param {readonly ExecutionResultEntry[]} results - Published or staged result metadata.
 * @param {string} error - Optional failure detail.
 * @returns {string} Pretty-printed newline-terminated manifest JSON.
 */
export const executionManifest = (
  status: WorkflowStatus,
  counters: WorkflowCounters,
  results: readonly ExecutionResultEntry[],
  error?: string,
): string =>
  `${JSON.stringify(
    {
      status,
      read: counters.read,
      accepted: counters.accepted,
      rejected: counters.rejected,
      results,
      ...(error ? { error } : {}),
    },
    null,
    2,
  )}\n`;

/**
 * Atomically publishes the execution manifest or returns it for stderr fallback.
 *
 * @param {AtomicOutputTarget} target - Prepared public manifest target.
 * @param {string} manifest - Complete manifest JSON.
 * @returns {Promise<string | undefined>} Undefined on success, otherwise fallback text.
 */
export const publishExecutionManifest = async (
  target: AtomicOutputTarget,
  manifest: string,
): Promise<string | undefined> => {
  try {
    await publishAtomicOutput(await stageAtomicOutput(target, Readable.from([manifest])));
    return undefined;
  } catch {
    return manifest;
  }
};
