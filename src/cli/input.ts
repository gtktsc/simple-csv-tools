import { readInput, type ReadInputOptions, readRawInputStream } from '@adapters/io';
import { detectUtf16Input, isUtf8Encoding, validateUtf8Input } from '@adapters/io/encoding';
import type { CliContext } from '@csv-types/cli';

/** Resolves command encoding independently of the host process environment. */
export const resolveInputEncoding = (encoding: string | undefined, context: CliContext): string =>
  encoding ?? context.env.SIMPLE_CSV_TOOLS_ENCODING ?? 'utf-8-sig';

const inputOptions = (context: CliContext, encoding: string | undefined): ReadInputOptions => {
  const { readStdinStream } = context;
  return {
    cwd: context.cwd,
    stdin: context.stdin,
    stdinBuffer: context.stdinBuffer,
    readStdin: context.readStdin,
    readStdinBuffer:
      context.readStdinBuffer ??
      (readStdinStream ? () => bufferInput(readStdinStream()) : undefined),
    readStdinStream,
    encoding: resolveInputEncoding(encoding, context),
  };
};

const bufferInput = async (input: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of input) chunks.push(chunk);
  return Buffer.concat(chunks);
};

/** Reads command text using explicit context encoding and buffered stdin providers. */
export const readCommandInput = (
  path: string | undefined,
  context: CliContext,
  encoding?: string,
): Promise<string> => readInput(path, inputOptions(context, encoding));

/** Supplies validated UTF-8 CSV bytes, buffering only legacy character encodings. */
export async function* readCsvInputStream(
  path: string | undefined,
  context: CliContext,
  encoding?: string,
  signal?: AbortSignal,
): AsyncIterable<Uint8Array> {
  const effectiveEncoding = resolveInputEncoding(encoding, context);
  if (!isUtf8Encoding(effectiveEncoding)) {
    yield Buffer.from(await readCommandInput(path, context, effectiveEncoding));
    return;
  }
  const input = validateUtf8Input(
    detectUtf16Input(
      readRawInputStream(path, {
        ...inputOptions(context, effectiveEncoding),
        stripNullBytes: false,
        signal,
      }),
      effectiveEncoding,
    ),
    effectiveEncoding,
  );
  for await (const chunk of input) {
    // File NUL removal follows validation so it cannot repair an invalid byte sequence.
    yield path && path !== '-' && chunk.includes(0) ? chunk.filter((byte) => byte !== 0) : chunk;
  }
}
