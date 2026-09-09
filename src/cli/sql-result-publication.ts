import { asErrorMessage } from '@cli/errors';
import { discardAtomicOutput, publishAtomicOutput, type StagedAtomicOutput } from '@cli/output';
import type { StagedSqlResult } from '@csv-types/cli';

export type { SqlResultPublicationEntry, StagedSqlResult } from '@csv-types/cli';

type PublicationOperations = {
  readonly publish: (staged: StagedAtomicOutput) => Promise<void>;
  readonly discard: (staged: StagedAtomicOutput) => Promise<void>;
};

/**
 * Publishes results sequentially; the set is not atomic.
 * After a failure, discards later files but keeps earlier stdout results marked as published.
 *
 * @param {readonly StagedSqlResult[]} results - Ordered staged query outputs and manifest entries.
 * @param {PublicationOperations} operations - Injectable publish/discard filesystem boundary.
 * @returns {Promise<boolean>} Whether any publication failed.
 */
export const publishSqlResultSet = async (
  results: readonly StagedSqlResult[],
  operations: PublicationOperations = {
    publish: publishAtomicOutput,
    discard: discardAtomicOutput,
  },
): Promise<boolean> => {
  let failed = false;
  for (const result of results) {
    if (failed) {
      result.entry.status = 'not_published';
      await operations.discard(result.staged);
      continue;
    }
    if (result.stdout) {
      result.entry.status = 'published';
      continue;
    }
    try {
      await operations.publish(result.staged);
      result.entry.status = 'published';
    } catch (error) {
      failed = true;
      result.entry.status = 'publish_failed';
      result.entry.error = asErrorMessage(error);
      await operations.discard(result.staged).catch(() => undefined);
    }
  }
  return failed;
};
