/** Runtime resources available to an in-process command handler. */
export type CliContext = {
  /** Working directory used to resolve relative paths. */
  cwd: string;
  /** Environment variables visible to the command. */
  env: NodeJS.ProcessEnv;
  /** Preloaded standard-input text, when available. */
  stdin?: string;
  /** Preloaded standard-input bytes, when available. */
  stdinBuffer?: Buffer;
  /** Lazily read standard-input text. */
  readStdin?: () => Promise<string | undefined>;
  /** Lazily read standard-input bytes. */
  readStdinBuffer?: () => Promise<Buffer | undefined>;
  /** Lazily stream standard-input bytes. */
  readStdinStream?: () => AsyncIterable<Uint8Array>;
  /** Runner-owned file publication flags available to side artifacts. */
  outputOptions?: {
    /** Requested primary output path, or dash for stdout. */
    readonly output?: string;
    /** Whether existing destination entries may be replaced. */
    readonly force: boolean;
    /** Whether missing destination parents may be created. */
    readonly mkdir: boolean;
  };
};
