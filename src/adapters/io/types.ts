/** Sources and decoding policy accepted by shared input adapters. */
export type ReadInputOptions = {
  /** Working directory used to resolve relative file paths. */
  cwd: string;
  /** Preloaded stdin text that avoids reading the process stream. */
  stdin?: string;
  /** Preloaded stdin bytes used by binary adapters. */
  stdinBuffer?: Buffer;
  /** Lazy text-stdin provider for command integration and tests. */
  readStdin?: () => Promise<string | undefined>;
  /** Lazy binary-stdin provider for command integration and tests. */
  readStdinBuffer?: () => Promise<Buffer | undefined>;
  /** Lazy streaming-stdin provider for bounded-memory pipelines. */
  readStdinStream?: () => AsyncIterable<Uint8Array>;
  /** Character encoding applied after decompression. */
  encoding?: string;
  /** Whether decoded NUL characters are removed. */
  stripNullBytes?: boolean;
};
