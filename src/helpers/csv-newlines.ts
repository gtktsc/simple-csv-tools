/**
 * Normalize explicit file input to universal newlines.
 *
 * @param {string} text - Decoded CSV input.
 * @param {boolean | undefined} stdinTextMode - Whether caller already applied text-mode newlines.
 * @returns {string} Input with CRLF and CR converted when binary-mode normalization is required.
 */
export const normalizeCsvInputText = (text: string, stdinTextMode: boolean | undefined): string => {
  return stdinTextMode === false ? text.replace(/\r\n?/g, '\n') : text;
};

/**
 * Chunk-safe counterpart to normalizeCsvInputText for UTF-8 CSV streams.
 * A trailing CR is retained until the next chunk distinguishes CRLF from CR.
 *
 * @param {AsyncIterable<Uint8Array>} input - Ordered UTF-8 byte chunks.
 * @param {boolean | undefined} stdinTextMode - Whether stream already uses text-mode newlines.
 * @returns {AsyncIterable<Uint8Array>} Byte chunks with universal newlines when required.
 */
export async function* normalizeCsvInputStream(
  input: AsyncIterable<Uint8Array>,
  stdinTextMode: boolean | undefined,
): AsyncIterable<Uint8Array> {
  if (stdinTextMode !== false) {
    yield* input;
    return;
  }

  let pendingCarriageReturn = false;
  for await (const chunk of input) {
    if (chunk.length === 0) continue;
    const output = new Uint8Array(chunk.length + (pendingCarriageReturn ? 1 : 0));
    let inputIndex = 0;
    let outputIndex = 0;

    if (pendingCarriageReturn) {
      output[outputIndex] = 0x0a;
      outputIndex += 1;
      if (chunk[0] === 0x0a) inputIndex += 1;
      pendingCarriageReturn = false;
    }

    while (inputIndex < chunk.length) {
      const byte = chunk[inputIndex];
      if (byte !== 0x0d) {
        output[outputIndex] = byte;
        outputIndex += 1;
        inputIndex += 1;
        continue;
      }

      inputIndex += 1;
      if (inputIndex === chunk.length) {
        pendingCarriageReturn = true;
        break;
      }

      output[outputIndex] = 0x0a;
      outputIndex += 1;
      if (chunk[inputIndex] === 0x0a) inputIndex += 1;
    }

    if (outputIndex > 0) yield output.subarray(0, outputIndex);
  }

  if (pendingCarriageReturn) yield Uint8Array.of(0x0a);
}
