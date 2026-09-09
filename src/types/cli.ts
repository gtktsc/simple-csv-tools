/** Compatibility facade for CLI domain types. */
export type { CliContext } from '@csv-types/cli/context';
export type {
  ArgparseSpecialAction,
  CommonOptions,
  PositionalArgs,
} from '@csv-types/cli/invocation';
export type {
  AtomicOutputTarget,
  AtomicOutputWriter,
  GlobalOutputOptions,
  StagedAtomicOutput,
} from '@csv-types/cli/output';
export type { CommandHandler, CliResult } from '@csv-types/cli/result';
export type {
  InputManifestCommandOptions,
  InvalidRecordMode,
  SchemaCommandOptions,
} from '@csv-types/cli/schema';
export type {
  CsvsqlArgs,
  NamedSqlResult,
  SqlResultPublicationEntry,
  SqlWorkflowOptions,
  StagedSqlResult,
} from '@csv-types/cli/sql-workflow';
export type { CliChunk, CliStreamResult, StreamingCommandHandler } from '@csv-types/cli/streaming';
