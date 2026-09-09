/** CLI failure carrying the process exit code expected by the command contract. */
export class CliError extends Error {
  readonly exitCode: number;

  /**
   * Creates a command failure with optional cause chaining.
   *
   * @param {string} message - User-facing error text.
   * @param {number} exitCode - Process status, normally 2 for argument errors.
   * @param {ErrorOptions} options - Optional underlying cause.
   */
  constructor(message: string, exitCode = 2, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

/** Domain failure marking a missing table header required by a command. */
export class RequiredHeaderError extends Error {
  /**
   * Creates a header failure with optional cause chaining.
   *
   * @param {string} message - Header requirement detail.
   * @param {ErrorOptions} options - Optional underlying cause.
   */
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RequiredHeaderError';
  }
}

const partialStdoutByError = new WeakMap<Error, string>();

/**
 * Attach output emitted before an otherwise catchable domain error.
 *
 * @template T
 * @param {T} error - Error instance used as weak-map identity.
 * @param {string} stdout - Output completed before the failure.
 * @returns {T} Original error for direct throwing.
 */
export const withCliErrorStdout = <T extends Error>(error: T, stdout: string): T => {
  if (stdout !== '') partialStdoutByError.set(error, stdout);
  return error;
};

/**
 * Reads output attached to a catchable CLI error.
 *
 * @param {unknown} error - Caught failure or rejection reason.
 * @returns {string} Partial stdout, or empty text when none is attached.
 */
export const cliErrorStdout = (error: unknown): string => {
  return error instanceof Error ? (partialStdoutByError.get(error) ?? '') : '';
};

const parsedVerboseByArgv = new WeakMap<readonly string[], boolean>();

/**
 * Records the parser-resolved verbose flag for one argument-array identity.
 *
 * @param {readonly string[]} argv - Source argument array retained by the runner.
 * @param {boolean} verbose - Parsed verbose state after argparse compatibility.
 * @returns {void}
 */
export const recordCliVerbose = (argv: readonly string[], verbose: boolean): void => {
  parsedVerboseByArgv.set(argv, verbose);
};

/**
 * Extracts stable user-facing text from an arbitrary failure value.
 *
 * Required-header failures retain their exception class prefix.
 *
 * @param {unknown} error - Caught failure or rejection reason.
 * @returns {string} Normalized message text.
 */
export const asErrorMessage = (error: unknown): string => {
  if (error instanceof RequiredHeaderError) {
    return `${error.name}: ${error.message}`;
  }
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
};

/**
 * Formats a CLI failure with optional native stack and cause chain.
 *
 * Argument errors never expose stacks; verbose state comes from parsed options
 * when available and raw flags otherwise.
 *
 * @param {unknown} error - Caught failure or rejection reason.
 * @param {object} options - Command context used for verbosity and diagnostics.
 * @param {string} options.command - Canonical command name.
 * @param {readonly string[]} options.argv - Command arguments after global option extraction.
 * @param {string} options.cwd - Working directory retained for diagnostic context.
 * @returns {string} Newline-terminated stderr text.
 */
export const formatCliError = (
  error: unknown,
  options: { command: string; argv: readonly string[]; cwd: string },
): string => {
  const message = asErrorMessage(error);

  if (error instanceof CliError && error.exitCode === 2) {
    return withTrailingNewline(message);
  }

  if (hasVerboseFlag(options.argv) && error instanceof Error && error.stack) {
    return withTrailingNewline(nativeStack(error, message));
  }

  return withTrailingNewline(message);
};

const hasVerboseFlag = (argv: readonly string[]): boolean => {
  const parsed = parsedVerboseByArgv.get(argv);
  if (parsed !== undefined) {
    return parsed;
  }

  for (const argument of argv) {
    if (argument === '--') {
      return false;
    }
    if (argument === '-v' || argument === '--verbose') {
      return true;
    }
  }
  return false;
};

const nativeStack = (error: Error, message: string): string => {
  return nativeStackWithCauses(error, message, new Set<Error>(), []);
};

const nativeStackWithCauses = (
  error: Error,
  message: string,
  seen: Set<Error>,
  ancestorFrames: readonly (readonly string[])[],
): string => {
  seen.add(error);
  const ownStack = nativeOwnStack(error, message);
  const rendered = trimInheritedFrameSuffix(ownStack, ancestorFrames);
  const ownFrames = ownStack.split('\n').filter(isNativeStackFrame);
  const cause = error.cause;
  if (cause === undefined) {
    return rendered;
  }
  if (!(cause instanceof Error)) {
    return `${rendered}\nCaused by: ${asErrorMessage(cause)}`;
  }
  if (seen.has(cause)) {
    return `${rendered}\nCaused by: ${asErrorMessage(cause)} [circular]`;
  }
  return `${rendered}\nCaused by: ${nativeStackWithCauses(cause, asErrorMessage(cause), seen, [
    ...ancestorFrames,
    ownFrames,
  ])}`;
};

const trimInheritedFrameSuffix = (
  stack: string,
  ancestorFrames: readonly (readonly string[])[],
): string => {
  if (ancestorFrames.length === 0) return stack;
  const lines = stack.split('\n');
  const firstFrame = lines.findIndex(isNativeStackFrame);
  if (firstFrame === -1 || !lines.slice(firstFrame).every(isNativeStackFrame)) return stack;

  const frames = lines.slice(firstFrame);
  for (let length = frames.length; length > 0; length -= 1) {
    const suffix = frames.slice(frames.length - length);
    if (ancestorFrames.some((ancestor) => containsFrameSequence(ancestor, suffix))) {
      return lines.slice(0, firstFrame + frames.length - length).join('\n');
    }
  }
  return stack;
};

const containsFrameSequence = (
  frames: readonly string[],
  candidate: readonly string[],
): boolean => {
  for (let start = 0; start + candidate.length <= frames.length; start += 1) {
    if (candidate.every((frame, offset) => frames[start + offset] === frame)) return true;
  }
  return false;
};

const isNativeStackFrame = (line: string): boolean => {
  return /^\s+at\s/.test(line);
};

const nativeOwnStack = (error: Error, message: string): string => {
  const stack = error.stack;
  if (!stack) {
    return message;
  }

  const label = error.toString();
  if (stack.startsWith(label)) {
    return `${message}${stack.slice(label.length)}`;
  }

  const firstNewline = stack.indexOf('\n');
  return firstNewline === -1 ? message : `${message}${stack.slice(firstNewline)}`;
};

const withTrailingNewline = (value: string): string => {
  return `${value.replace(/\n+$/, '')}\n`;
};
