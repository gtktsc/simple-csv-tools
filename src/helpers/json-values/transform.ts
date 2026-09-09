import type { JsonMarkers, TransformedJson } from '@helpers/json-values/types';

/**
 * Replace supported nonstandard constants while mapping transformed offsets to source offsets.
 *
 * @param {string} input - Original JSON-like source.
 * @returns {TransformedJson} Valid JSON source, unique markers, and position mapping.
 */
export const transformJson = (input: string): TransformedJson => {
  const markers = createJsonMarkers(input);
  let source = '';
  const originalPositions: number[] = [];
  let index = 0;
  let inString = false;
  let escaped = false;
  let previousSignificant: string | undefined;
  const containers: Array<'array' | 'object'> = [];

  const appendOriginal = (character: string, originalIndex: number): void => {
    source += character;
    originalPositions.push(originalIndex);
  };
  const appendReplacement = (replacement: string, originalIndex: number): void => {
    source += replacement;
    originalPositions.push(...replacement.split('').map(() => originalIndex));
  };

  while (index < input.length) {
    const character = input.charAt(index);
    if (inString) {
      appendOriginal(character, index);
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
        previousSignificant = character;
      }
      index += 1;
      continue;
    }
    if (character === '"') {
      inString = true;
      appendOriginal(character, index);
      index += 1;
      continue;
    }

    const constant = jsonConstantAt(input, index);
    if (constant && isJsonValuePosition(previousSignificant, containers)) {
      appendReplacement(JSON.stringify(markers[constant.marker]), index);
      previousSignificant = constant.text.charAt(constant.text.length - 1);
      index += constant.text.length;
      continue;
    }

    appendOriginal(character, index);
    if (!/\s/.test(character)) {
      updateJsonContainers(containers, character);
      previousSignificant = character;
    }
    index += 1;
  }

  originalPositions.push(input.length);
  return { markers, originalPositions, source };
};

const isJsonValuePosition = (
  previousSignificant: string | undefined,
  containers: Array<'array' | 'object'>,
): boolean => {
  if (
    previousSignificant === undefined ||
    previousSignificant === ':' ||
    previousSignificant === '['
  ) {
    return true;
  }
  return previousSignificant === ',' && containers.at(-1) === 'array';
};

/**
 * Update a JSON container stack for one structural character outside strings.
 *
 * @param {Array<'array' | 'object'>} containers - Mutable nesting stack.
 * @param {string} character - Current source character.
 * @returns {void}
 */
export const updateJsonContainers = (
  containers: Array<'array' | 'object'>,
  character: string,
): void => {
  if (character === '[') {
    containers.push('array');
  } else if (character === '{') {
    containers.push('object');
  } else if (
    (character === ']' && containers.at(-1) === 'array') ||
    (character === '}' && containers.at(-1) === 'object')
  ) {
    containers.pop();
  }
};

const jsonConstantAt = (
  input: string,
  index: number,
): { marker: keyof JsonMarkers; text: string } | undefined => {
  for (const [text, marker] of [
    ['-Infinity', 'negativeInfinity'],
    ['Infinity', 'infinity'],
    ['NaN', 'nan'],
  ] as const) {
    if (input.startsWith(text, index)) {
      return { marker, text };
    }
  }
  return undefined;
};

const createJsonMarkers = (input: string): JsonMarkers => {
  const strings = decodedJsonStrings(input);
  let suffix = 0;
  while (true) {
    const prefix = `\0simple-csv-tools-json-${suffix}:`;
    const markers = {
      infinity: `${prefix}Infinity`,
      nan: `${prefix}NaN`,
      negativeInfinity: `${prefix}-Infinity`,
    };
    if (!Object.values(markers).some((marker) => strings.has(marker))) {
      return markers;
    }
    suffix += 1;
  }
};

const decodedJsonStrings = (input: string): Set<string> => {
  const values = new Set<string>();
  let index = 0;
  while (index < input.length) {
    if (input[index] !== '"') {
      index += 1;
      continue;
    }
    const start = index;
    let escaped = false;
    index += 1;
    while (index < input.length) {
      const character = input.charAt(index);
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        const value = decodeJsonString(input.slice(start, index + 1));
        if (value !== undefined) {
          values.add(value);
        }
        index += 1;
        break;
      }
      index += 1;
    }
  }
  return values;
};

const decodeJsonString = (input: string): string | undefined => {
  try {
    return JSON.parse(input) as string;
  } catch {
    return undefined;
  }
};

/**
 * Restore a substituted NaN or infinity marker without matching ordinary user strings.
 *
 * @param {unknown} value - Parsed candidate value.
 * @param {JsonMarkers} markers - Unique markers generated for this source.
 * @returns {{ matched: true; value: number } | { matched: false }} Match state and restored value.
 */
export const restoreJsonConstant = (
  value: unknown,
  markers: JsonMarkers,
): { matched: true; value: number } | { matched: false } => {
  if (value === markers.nan) {
    return { matched: true, value: Number.NaN };
  }
  if (value === markers.infinity) {
    return { matched: true, value: Infinity };
  }
  if (value === markers.negativeInfinity) {
    return { matched: true, value: -Infinity };
  }
  return { matched: false };
};
