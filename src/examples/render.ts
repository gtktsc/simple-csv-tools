import type { Example } from '@csv-types/examples';

import { examples } from './collection.js';

/** Render example titles and outputs as terminal-friendly text. */
export const renderExamples = async (source: readonly Example[] = examples): Promise<string> => {
  const sections: string[] = [];
  for (const example of source) {
    const output = await example.render();
    sections.push(`${example.title}\n${output.trimEnd()}`);
  }

  return `${sections.join('\n\n')}\n`;
};
