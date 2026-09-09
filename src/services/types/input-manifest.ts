/** One validated file reference and row metadata from an input manifest. */
export type ManifestInputSource = {
  /** Absolute source file path resolved relative to the manifest. */
  readonly path: string;
  /** Selected metadata values keyed by manifest header. */
  readonly metadata: Readonly<Record<string, string>>;
  /** One-based manifest line containing the source reference. */
  readonly manifestLine: number;
};

/** Validated input manifest ready for multi-source command execution. */
export type InputManifest = {
  /** Absolute manifest file path. */
  readonly path: string;
  /** Metadata headers retained in requested output order. */
  readonly metadataHeaders: readonly string[];
  /** Validated regular-file sources in manifest row order. */
  readonly sources: readonly ManifestInputSource[];
};
