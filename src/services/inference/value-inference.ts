import type { InferenceOptions, JsonScalar } from '@csv-types/inference';
import { isNullLike } from '@helpers/nulls';
import { parseTypedNumber, stripWhitespace } from '@services/inference/typed';

export type { InferenceOptions, JsonScalar } from '@csv-types/inference';

/**
 * Converts CSV text to an inferred JSON scalar.
 *
 * Explicitly disabled inference preserves the original text; otherwise null,
 * boolean, and locale-aware numeric forms are recognized in that order.
 *
 * @param {string} value - Source field text.
 * @param {InferenceOptions} options - Inference, null-token, and locale rules.
 * @returns {JsonScalar} Inferred scalar or the original text when no rule matches.
 */
export const inferTypedLikeValue = (value: string, options: InferenceOptions = {}): JsonScalar => {
  if (options.noInference) {
    return value;
  }

  if (isNullLike(value, options)) {
    return null;
  }

  const trimmed = stripWhitespace(value);
  if (/^(true|false)$/i.test(trimmed)) {
    return trimmed.toLowerCase() === 'true';
  }

  const numberValue = parseTypedNumber(value, options);
  if (numberValue !== undefined) {
    return numberValue;
  }

  return value;
};

/**
 * Serializes an inferred JSON scalar for CSV output.
 *
 * @param {JsonScalar} value - Scalar value to serialize.
 * @returns {string} Empty text for null, otherwise the scalar string form.
 */
export const formatTypedLikeValue = (value: JsonScalar): string => {
  if (value === null) {
    return '';
  }

  return String(value);
};
