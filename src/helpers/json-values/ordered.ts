import { createJsonNumber, JSON_NUMBER_PREFIX } from '@helpers/json-values/numbers';
import { restoreJsonConstant } from '@helpers/json-values/transform';
import type { JsonMarkers } from '@helpers/json-values/types';

type OrderedJsonState = {
  readonly markers: JsonMarkers;
  readonly preserveNumberText: boolean;
  readonly source: string;
  index: number;
};

/**
 * Parse transformed JSON while retaining source property order in maps.
 *
 * @param {string} source - JSON source after constant substitution.
 * @param {JsonMarkers} markers - Collision-free tokens representing nonstandard constants.
 * @param {boolean} preserveNumberText - Whether numeric values retain exact token text.
 * @returns {unknown} Parsed structure with objects represented as insertion-ordered maps.
 */
export const parseOrderedJson = (
  source: string,
  markers: JsonMarkers,
  preserveNumberText: boolean,
): unknown => {
  const state: OrderedJsonState = { source, markers, preserveNumberText, index: 0 };
  skipOrderedJsonWhitespace(state);
  return parseOrderedJsonValue(state);
};

const parseOrderedJsonValue = (state: OrderedJsonState): unknown => {
  skipOrderedJsonWhitespace(state);
  const character = state.source[state.index];
  if (character === '{') return parseOrderedJsonObject(state);
  if (character === '[') return parseOrderedJsonArray(state);
  if (character === '"') {
    const value = parseOrderedJsonString(state);
    const constant = restoreJsonConstant(value, state.markers);
    return constant.matched ? constant.value : value;
  }
  if (state.source.startsWith('true', state.index)) {
    state.index += 4;
    return true;
  }
  if (state.source.startsWith('false', state.index)) {
    state.index += 5;
    return false;
  }
  if (state.source.startsWith('null', state.index)) {
    state.index += 4;
    return null;
  }
  const token = JSON_NUMBER_PREFIX.exec(state.source.slice(state.index))?.[0] as string;
  state.index += token.length;
  const value = Number(token);
  return state.preserveNumberText ? createJsonNumber(token, value) : value;
};

const parseOrderedJsonObject = (state: OrderedJsonState): Map<string, unknown> => {
  const value = new Map<string, unknown>();
  state.index += 1;
  skipOrderedJsonWhitespace(state);
  while (state.source[state.index] !== '}') {
    const key = parseOrderedJsonString(state);
    skipOrderedJsonWhitespace(state);
    state.index += 1;
    value.set(key, parseOrderedJsonValue(state));
    skipOrderedJsonWhitespace(state);
    if (state.source[state.index] === ',') {
      state.index += 1;
      skipOrderedJsonWhitespace(state);
    }
  }
  state.index += 1;
  return value;
};

const parseOrderedJsonArray = (state: OrderedJsonState): unknown[] => {
  const value: unknown[] = [];
  state.index += 1;
  skipOrderedJsonWhitespace(state);
  while (state.source[state.index] !== ']') {
    value.push(parseOrderedJsonValue(state));
    skipOrderedJsonWhitespace(state);
    if (state.source[state.index] === ',') {
      state.index += 1;
      skipOrderedJsonWhitespace(state);
    }
  }
  state.index += 1;
  return value;
};

const parseOrderedJsonString = (state: OrderedJsonState): string => {
  const start = state.index;
  let escaped = false;
  state.index += 1;
  while (state.index < state.source.length) {
    const character = state.source[state.index];
    state.index += 1;
    if (escaped) {
      escaped = false;
    } else if (character === '\\') {
      escaped = true;
    } else if (character === '"') {
      break;
    }
  }
  return JSON.parse(state.source.slice(start, state.index)) as string;
};

const skipOrderedJsonWhitespace = (state: OrderedJsonState): void => {
  while (/^[\t\n\r ]$/.test(state.source.charAt(state.index))) {
    state.index += 1;
  }
};
