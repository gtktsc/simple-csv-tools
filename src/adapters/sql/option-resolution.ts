import { parseLiteral } from '@adapters/sql/option-literals';
import { defineSqlOptionProperty, isSqlOptionRecord } from '@adapters/sql/option-properties';
import type {
  ResolvedSqlEngineOptions,
  ResolvedSqlExecutionOptions,
  SqlOptionValue,
  SupportedSqlBackend,
} from '@csv-types/sql';

/**
 * Parses alternating CLI key/value arguments into an own-property option record.
 *
 * @param {readonly unknown[] | undefined} values - Alternating option names and expressions.
 * @returns {Record<string, SqlOptionValue>} Parsed options preserving insertion order.
 * @throws {Error | SyntaxError} When pairs are incomplete or a literal is malformed.
 */
export const parseSqlOptionPairs = (
  values: readonly unknown[] | undefined,
): Record<string, SqlOptionValue> => {
  if (!values || values.length === 0) {
    return {};
  }
  if (values.length % 2 !== 0) {
    throw new Error('SQL options must be provided as key/value pairs.');
  }

  const options: Record<string, SqlOptionValue> = {};
  for (let index = 0; index < values.length; index += 2) {
    defineSqlOptionProperty(
      options,
      String(values[index]),
      parseLiteral(String(values[index + 1])),
    );
  }
  return options;
};

/**
 * Validates and converts public engine options to native-driver settings.
 *
 * Unsupported SQLAlchemy options fail closed; Oracle thick mode is the only
 * translated engine option.
 *
 * @param {Readonly<Record<string, SqlOptionValue>>} options - Parsed engine options.
 * @param {SupportedSqlBackend} backend - Selected native backend, when known.
 * @returns {ResolvedSqlEngineOptions} Driver-independent engine settings.
 * @throws {Error} When an option or backend combination is unsupported.
 */
export const resolveEngineOptions = (
  options: Readonly<Record<string, SqlOptionValue>>,
  backend?: SupportedSqlBackend,
): ResolvedSqlEngineOptions => {
  const resolved: ResolvedSqlEngineOptions = {};
  for (const [key, value] of Object.entries(options)) {
    if (key === 'echo' && value === false) {
      continue;
    }
    if (key === 'echo' && typeof value === 'string') {
      throw new Error(`KeyError: '${value}'`);
    }
    if (key === 'thick_mode' && (value === false || value === true || isSqlOptionRecord(value))) {
      if (backend !== 'oracle') {
        throw new Error("Engine option 'thick_mode' is only supported for Oracle.");
      }
      if (value !== false) {
        resolved.thickMode = value;
      }
      continue;
    }
    throw new Error(
      `Unsupported engine option '${key}'. Native drivers do not implement this SQLAlchemy option.`,
    );
  }
  return resolved;
};

/**
 * Asserts that parsed engine options are supported by the selected native backend.
 *
 * @param {Readonly<Record<string, SqlOptionValue>>} options - Parsed engine options.
 * @param {SupportedSqlBackend} backend - Selected native backend, when known.
 * @returns {void}
 * @throws {Error} When option resolution fails.
 */
export const validateEngineOptions = (
  options: Readonly<Record<string, SqlOptionValue>>,
  backend?: SupportedSqlBackend,
): void => {
  resolveEngineOptions(options, backend);
};

/**
 * Converts SQLAlchemy-style execution options to stream controls.
 *
 * Yield size takes precedence over maximum row buffer and defaults to 100 rows.
 *
 * @param {Readonly<Record<string, SqlOptionValue>>} options - Parsed execution options.
 * @returns {ResolvedSqlExecutionOptions} Validated batching and parameter settings.
 * @throws {Error} When a value is invalid or an option is unsupported.
 */
export const resolveExecutionOptions = (
  options: Readonly<Record<string, SqlOptionValue>>,
): ResolvedSqlExecutionOptions => {
  let maxRowBuffer: number | undefined;
  let yieldPer: number | undefined;
  let noParameters = true;
  let streamResults = true;
  for (const [key, value] of Object.entries(options)) {
    if (key === 'stream_results' && typeof value === 'boolean') {
      streamResults = value;
      continue;
    }
    if (key === 'no_parameters' && typeof value === 'boolean') {
      noParameters = value;
      continue;
    }
    if (
      (key === 'max_row_buffer' || key === 'yield_per') &&
      Number.isInteger(value) &&
      Number(value) > 0
    ) {
      if (key === 'yield_per') {
        yieldPer = Number(value);
      } else {
        maxRowBuffer = Number(value);
      }
      continue;
    }
    if (key === 'max_row_buffer' || key === 'yield_per') {
      throw new Error(`Execution option '${key}' must be a positive integer.`);
    }
    throw new Error(
      `Unsupported execution option '${key}'. Native drivers do not implement this SQLAlchemy option.`,
    );
  }
  return { batchSize: yieldPer ?? maxRowBuffer ?? 100, noParameters, streamResults };
};

/**
 * Asserts that parsed execution options can be mapped to native drivers.
 *
 * @param {Readonly<Record<string, SqlOptionValue>>} options - Parsed execution options.
 * @returns {void}
 * @throws {Error} When option resolution fails.
 */
export const validateExecutionOptions = (
  options: Readonly<Record<string, SqlOptionValue>>,
): void => {
  resolveExecutionOptions(options);
};
