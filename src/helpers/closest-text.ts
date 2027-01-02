const MAX_EDITS = 2;

const editDistance = (left: string, right: string): number => {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current.push(
        Math.min(
          previous[column] + 1,
          current[column - 1] + 1,
          previous[column - 1] + (left[row - 1] === right[column - 1] ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[right.length];
};

/**
 * Finds the candidate that differs from a mistyped word by at most two letters.
 *
 * @param {string} text - Word to look up.
 * @param {Iterable<string>} candidates - Known words.
 * @returns {string | undefined} Nearest candidate, or undefined when none is close.
 */
export const closestText = (text: string, candidates: Iterable<string>): string | undefined => {
  let closest: string | undefined;
  let smallest = MAX_EDITS + 1;
  for (const candidate of candidates) {
    if (Math.abs(candidate.length - text.length) >= smallest) continue;
    const distance = editDistance(text, candidate);
    if (distance < smallest) {
      closest = candidate;
      smallest = distance;
    }
  }
  return closest;
};
