import { Console } from 'node:console';
import { once } from 'node:events';
import repl from 'node:repl';
import { PassThrough, type Readable, Writable } from 'node:stream';

import { VERSION } from '@package-version';
import {
  detectArgparseSpecialAction,
  parseCommandArgs,
  type PositionalArgs,
  positionalFile,
} from '@cli/commands/helpers';
import { CliError, formatCliError } from '@cli/errors';
import { readCommandInput } from '@cli/input';
import {
  addCommonOptions,
  commonDialect,
  commonInferenceOptions,
  type CommonOptions,
} from '@cli/options';
import { isBrokenPipe, writeChunk } from '@cli/output';
import type { CliContext, CliResult } from '@cli/run';
import { inferTypedColumnTypes } from '@services/inference/typed';
import { parseCsv } from '@services/parsing/csv';

type CsvjsArgs = {
  dict?: boolean;
  typed?: boolean;
  noInference?: boolean;
} & CommonOptions &
  PositionalArgs;

type CsvjsSession = {
  command: 'simple-csv-js';
  welcome: string;
  globals: Record<string, unknown>;
};

/**
 * Runs a scripted JavaScript REPL session with CSV-derived globals.
 *
 * @param {string[]} argv - Raw csvjs arguments.
 * @param {CliContext} context - Working directory and scripted stdin source.
 * @returns {Promise<CliResult>} Captured REPL output and welcome text.
 */
export const csvjs = async (argv: string[], context: CliContext): Promise<CliResult> => {
  return runCsvjsSession(argv, context);
};

const runCsvjsSession = async (argv: string[], context: CliContext): Promise<CliResult> => {
  const session = await prepareCsvjsSession(argv, context);
  const input = new PassThrough();
  let stdout = '';
  const output = new Writable({
    write: (chunk, _encoding, callback) => {
      stdout += Buffer.from(chunk).toString('utf8');
      callback();
    },
  });
  const server = startCsvjsRepl(input, output, session.globals, session.command);
  input.end(context.stdin ?? (await context.readStdin?.()) ?? '');
  await once(server, 'exit');
  return { exitCode: 0, stdout, stderr: session.welcome };
};

/**
 * Runs the interactive csvjs process boundary against native stdin/stdout.
 *
 * @param {string[]} argv - Raw process arguments excluding executable names.
 * @returns {Promise<void>} Resolves after help, version, REPL exit, or error reporting.
 */
export const runCsvjsProcess = async (argv = process.argv.slice(2)): Promise<void> => {
  const command = 'simple-csv-js';
  try {
    const action = detectArgparseSpecialAction(command, argv);
    if (action === 'version' || action === 'help') {
      await writeChunk(
        process.stdout,
        action === 'version'
          ? `${command} ${VERSION}\n`
          : 'Usage: simple-csv-js [options] FILE\n\nLoad CSV data into a native JavaScript REPL.\n',
      );
      process.exitCode = 0;
      return;
    }
    const session = await prepareCsvjsSession(argv, { cwd: process.cwd(), env: process.env });
    process.stderr.write(session.welcome);
    const server = startCsvjsRepl(process.stdin, process.stdout, session.globals, session.command);
    const onOutputError = (error: Error): void => {
      server.emit('error', error);
    };
    process.stdout.on('error', onOutputError);
    try {
      await once(server, 'exit');
    } finally {
      process.stdout.off('error', onOutputError);
      server.close();
      process.stdin.pause();
    }
    process.exitCode = 0;
  } catch (error) {
    if (isBrokenPipe(error)) {
      process.exitCode = 0;
      return;
    }
    process.stderr.write(formatCliError(error, { argv, command, cwd: process.cwd() }));
    process.exitCode = error instanceof CliError ? error.exitCode : 1;
  }
};

const prepareCsvjsSession = async (argv: string[], context: CliContext): Promise<CsvjsSession> => {
  const command = 'simple-csv-js';
  const args = await parseCommandArgs<CsvjsArgs>(command, argv, (parser) =>
    addCommonOptions(parser)
      .usage('Usage: $0 [options] FILE')
      .option('dict', { type: 'boolean', default: false })
      .option('typed', { type: 'boolean', default: false })
      .option('no-number-ellipsis', { type: 'boolean', default: false })
      .option('no-inference', { alias: 'I', type: 'boolean', default: false }),
  );
  const inputFile = positionalFile(args);
  if (!inputFile || inputFile === '-') {
    throw new CliError(
      'simple-csv-js cannot accept CSV data via STDIN because STDIN is reserved for the REPL.',
      2,
    );
  }
  if (args.dict && args.noHeaderRow) {
    throw new CliError('--dict requires a header row.', 2);
  }

  const input = await readCommandInput(inputFile, context, args.encoding);
  const parsed = parseCsv(input, commonDialect(args));
  const rows = args.noHeaderRow ? parsed.rows : [parsed.headers, ...parsed.rows];
  const dictRows = parsed.rows.map((row) =>
    Object.fromEntries(parsed.headers.map((header, index) => [header, row[index] ?? ''])),
  );
  const table = {
    columnNames: [...parsed.headers],
    rows: parsed.rows.map((row) =>
      Object.fromEntries(parsed.headers.map((header, index) => [header, row[index] ?? ''])),
    ),
    columnTypes: args.noInference
      ? parsed.headers.map(() => 'text')
      : inferTypedColumnTypes(parsed.rows, parsed.headers.length, commonInferenceOptions(args)),
  };

  const variable = args.typed ? 'table' : 'reader';
  const globals = args.typed
    ? { table }
    : { reader: new CsvjsReader<unknown>(args.dict ? dictRows : rows) };
  return {
    command,
    globals,
    welcome: `${command}: loaded "${inputFile}" as ${variable}. JavaScript REPL; use .exit or Ctrl-D to quit.\n`,
  };
};

const ttyFlag = (stream: object): boolean | undefined => (stream as { isTTY?: boolean }).isTTY;

const startCsvjsRepl = (
  input: Readable,
  output: NodeJS.WritableStream,
  globals: Record<string, unknown>,
  command: 'simple-csv-js',
): repl.REPLServer => {
  const server = repl.start({
    input,
    output,
    prompt: `${command}> `,
    terminal: ttyFlag(input) && ttyFlag(output),
    useColors: false,
    breakEvalOnSigint: true,
  });
  Object.assign(server.context, globals);
  server.context.console = new Console(output, output);
  server.context.exit = () => {
    server.close();
  };
  server.context.quit = () => {
    server.close();
  };
  return server;
};

class CsvjsReader<T> implements IterableIterator<T> {
  lineNumber = 0;
  readonly #rows: readonly T[];

  constructor(rows: readonly T[]) {
    this.#rows = rows;
  }

  next(): IteratorResult<T> {
    const value = this.#rows[this.lineNumber];
    if (value === undefined) {
      return { done: true, value: undefined };
    }
    this.lineNumber += 1;
    return { done: false, value };
  }

  [Symbol.iterator](): IterableIterator<T> {
    return this;
  }
}
