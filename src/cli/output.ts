import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { type FileHandle, link, lstat, mkdir, open, rename, stat, unlink } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';

import { CliError } from '@cli/errors';
import type {
  AtomicOutputTarget,
  AtomicOutputWriter,
  CliChunk,
  GlobalOutputOptions,
  StagedAtomicOutput,
} from '@csv-types/cli';

export type {
  AtomicOutputTarget,
  AtomicOutputWriter,
  GlobalOutputOptions,
  StagedAtomicOutput,
} from '@csv-types/cli';

export const writeChunk = async (stream: NodeJS.WriteStream, chunk: CliChunk): Promise<void> => {
  if (!stream.write(chunk)) {
    await once(stream, 'drain');
  }
};

export const isBrokenPipe = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && error.code === 'EPIPE';

/**
 * Extract exact runner-owned output options without changing command option abbreviation.
 *
 * @param {readonly string[]} argv - Raw command arguments.
 * @returns {GlobalOutputOptions} Remaining command tokens and output publication policy.
 * @throws {CliError} When output syntax is missing, empty, or repeated.
 */
export const parseGlobalOutputOptions = (argv: readonly string[]): GlobalOutputOptions => {
  const commandArgv: string[] = [];
  let output: string | undefined;
  let force = false;
  let makeDirectories = false;
  let parsingOptions = true;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!parsingOptions) {
      commandArgv.push(argument);
      continue;
    }
    if (argument === '--') {
      parsingOptions = false;
      commandArgv.push(argument);
      continue;
    }
    if (argument === '--force') {
      force = true;
      continue;
    }
    if (argument === '--mkdir') {
      makeDirectories = true;
      continue;
    }
    if (isGlobalOutputOption(argument)) {
      if (output !== undefined) {
        throw new CliError('--output may be specified once');
      }
      if (argument === '--output') {
        const value = argv[index + 1];
        if (missingGlobalOutputValue(value)) {
          throw new CliError('argument --output: expected one argument');
        }
        output = value;
        index += 1;
      } else {
        output = argument.slice('--output='.length);
      }
      if (output === '') {
        throw new CliError('argument --output: value must not be empty');
      }
      continue;
    }
    commandArgv.push(argument);
  }

  return { argv: commandArgv, output, force, mkdir: makeDirectories };
};

const isGlobalOutputOption = (argument: string): boolean =>
  argument === '--output' || argument.startsWith('--output=');

const missingGlobalOutputValue = (value: string | undefined): boolean => {
  if (value === undefined) return true;
  return ['--', '--force', '--mkdir', '--output'].includes(value) || value.startsWith('--output=');
};

/**
 * Validate a destination before command work starts.
 *
 * @param {string} output - User-provided destination path.
 * @param {object} options - Resolution and replacement policy.
 * @param {string} options.cwd - Working directory for relative destinations.
 * @param {boolean} options.force - Whether an existing non-directory entry may be replaced.
 * @param {boolean} options.mkdir - Whether missing parent directories are created.
 * @returns {Promise<AtomicOutputTarget>} Resolved target safe for later staging.
 * @throws {CliError} When parent or destination state violates the policy.
 */
export const prepareAtomicOutputTarget = async (
  output: string,
  options: { readonly cwd: string; readonly force: boolean; readonly mkdir: boolean },
): Promise<AtomicOutputTarget> => {
  const targetPath = resolve(options.cwd, output);
  const parentPath = dirname(targetPath);

  if (options.mkdir) {
    await mkdir(parentPath, { recursive: true });
  } else {
    try {
      const parent = await stat(parentPath);
      if (!parent.isDirectory())
        throw new CliError(`output parent is not a directory: ${parentPath}`);
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError(`output parent does not exist; use --mkdir: ${parentPath}`, 2, {
        cause: error,
      });
    }
  }

  const existing = await optionalLstat(targetPath);
  if (existing?.isDirectory()) {
    throw new CliError(`output path is a directory: ${targetPath}`);
  }
  if (existing !== undefined && !options.force) {
    throw new CliError(`output already exists; use --force: ${targetPath}`);
  }

  return { path: targetPath, force: options.force };
};

/**
 * Initialize output, then write and fsync a sibling temporary file without publishing it.
 *
 * @param {AtomicOutputTarget} target - Prevalidated destination and replacement policy.
 * @param {AsyncIterable<CliChunk>} chunks - Output chunks consumed with bounded memory.
 * @param {(error: unknown) => void} onError - Optional failure notification before input cleanup.
 * @returns {Promise<StagedAtomicOutput>} Temporary file ready for atomic publication.
 * @throws {Error} When temporary creation, writing, sync, or cleanup fails.
 */
export const stageAtomicOutput = async (
  target: AtomicOutputTarget,
  chunks: AsyncIterable<CliChunk>,
  onError?: (error: unknown) => void,
): Promise<StagedAtomicOutput> => {
  const temporaryPath = siblingTemporaryPath(target.path);
  const iterator = chunks[Symbol.asyncIterator]();
  let handle: FileHandle | undefined;
  try {
    let next = await iterator.next();
    handle = await open(temporaryPath, 'wx', 0o600);
    while (!next.done) {
      await handle.writeFile(next.value);
      next = await iterator.next();
    }
    await handle.sync();
    await handle.close();
    handle = undefined;
    return { ...target, temporaryPath };
  } catch (error) {
    onError?.(error);
    await Promise.allSettled([iterator.return?.()]);
    await closeIgnoringErrors(handle);
    await unlinkIgnoringMissing(temporaryPath);
    throw error;
  }
};

/**
 * Open a bounded-memory writer for a side artifact such as rejects JSONL.
 *
 * @param {AtomicOutputTarget} target - Prevalidated destination and replacement policy.
 * @returns {Promise<AtomicOutputWriter>} Stateful writer supporting finish or discard.
 * @throws {Error} When the sibling temporary file cannot be created.
 */
export const createAtomicOutputWriter = async (
  target: AtomicOutputTarget,
): Promise<AtomicOutputWriter> => {
  const temporaryPath = siblingTemporaryPath(target.path);
  let handle: FileHandle | undefined = await open(temporaryPath, 'wx', 0o600);
  let finished = false;
  return {
    write: async (chunk) => {
      if (!handle || finished) throw new Error('atomic output writer is closed');
      await handle.writeFile(chunk);
    },
    finish: async () => {
      if (!handle || finished) throw new Error('atomic output writer is closed');
      await handle.sync();
      await handle.close();
      handle = undefined;
      finished = true;
      return { ...target, temporaryPath };
    },
    discard: async () => {
      finished = true;
      await closeIgnoringErrors(handle);
      handle = undefined;
      await unlinkIgnoringMissing(temporaryPath);
    },
  };
};

/**
 * Publish one staged file atomically; no-force publication is race-safe.
 *
 * @param {StagedAtomicOutput} staged - Synced temporary file and destination policy.
 * @returns {Promise<void>} Resolves after atomic visibility and temporary cleanup.
 * @throws {CliError | Error} When publication races or filesystem operations fail.
 */
export const publishAtomicOutput = async (staged: StagedAtomicOutput): Promise<void> => {
  try {
    if (staged.force) {
      await rename(staged.temporaryPath, staged.path);
      return;
    }

    // Node lacks a portable no-replace rename.
    // A sibling hard link publishes atomically without overwriting concurrent output.
    await link(staged.temporaryPath, staged.path);
    await unlink(staged.temporaryPath);
  } catch (error) {
    await unlinkIgnoringMissing(staged.temporaryPath);
    if (isAlreadyExists(error)) {
      throw new CliError(`output already exists; use --force: ${staged.path}`, 2, {
        cause: error,
      });
    }
    throw error;
  }
};

/**
 * Removes a staged temporary output without publishing it.
 *
 * Missing temporary files are treated as already discarded.
 *
 * @param {StagedAtomicOutput} staged - Temporary output to remove.
 * @returns {Promise<void>} Resolves after cleanup.
 */
export const discardAtomicOutput = async (staged: StagedAtomicOutput): Promise<void> => {
  await unlinkIgnoringMissing(staged.temporaryPath);
};

const optionalLstat = async (
  path: string,
): Promise<Awaited<ReturnType<typeof lstat>> | undefined> => {
  try {
    return await lstat(path);
  } catch (error) {
    if (isMissing(error)) return undefined;
    throw error;
  }
};

const siblingTemporaryPath = (targetPath: string): string =>
  resolve(dirname(targetPath), `.${basename(targetPath)}.${process.pid}.${randomUUID()}.tmp`);

const unlinkIgnoringMissing = async (path: string): Promise<void> => {
  try {
    await unlink(path);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
};

const closeIgnoringErrors = async (handle: FileHandle | undefined): Promise<void> => {
  try {
    await handle?.close();
  } catch {
    // Ignore close errors so they do not mask the original write error.
  }
};

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'ENOENT';

const isAlreadyExists = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && (error as NodeJS.ErrnoException).code === 'EEXIST';
