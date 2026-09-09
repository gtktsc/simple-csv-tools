import { glob } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { argparseOptionValueCount } from '@cli/commands/argparse-core';

// Exact workflow options are extracted before the manifest-backed parser.
const workflowValueOptions = new Set([
  '--output',
  '--schema',
  '--on-invalid',
  '--rejects',
  '--query-file',
  '--script',
  '--result',
  '--execution-manifest',
  '--inputs',
  '--path-column',
  '--metadata',
]);

/**
 * Applies shell-like home and environment expansion plus positional globs on Windows.
 *
 * Option values remain literal glob patterns. Unmatched or invalid positional
 * patterns preserve their expanded literal argument.
 *
 * @param {readonly string[]} argv - Raw Windows process arguments.
 * @param {object} options - Expansion environment.
 * @param {string} options.cwd - Working directory for glob matching.
 * @param {NodeJS.ProcessEnv} options.env - Environment-variable source.
 * @param {string} [options.home] - Injectable home directory override.
 * @param {string} [options.command] - Command whose option values must remain literal.
 * @returns {Promise<string[]>} Expanded arguments preserving source order.
 */
export const expandWindowsArguments = async (
  argv: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; home?: string; command?: string },
): Promise<string[]> => {
  const expanded = argv.map((argument) =>
    expandEnvironment(expandHome(argument, options.home ?? homedir()), options.env),
  );
  const output: string[] = [];
  let optionsEnabled = true;
  for (let index = 0; index < expanded.length; index += 1) {
    const argument = expanded[index];
    if (optionsEnabled && argument.startsWith('-') && argument !== '-') {
      output.push(argument);
      if (argument === '--') {
        optionsEnabled = false;
        continue;
      }
      const consumed = workflowValueOptions.has(argument)
        ? 1
        : argparseOptionValueCount(options.command ?? '', expanded, index);
      output.push(...expanded.slice(index + 1, index + consumed + 1));
      index += consumed;
      continue;
    }
    const matches = await globMatches(argument, options.cwd);
    output.push(...(matches.length > 0 ? matches : [argument]));
  }
  return output;
};

const expandHome = (value: string, home: string): string => {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return join(home, value.slice(2));
  }
  return value;
};

const expandEnvironment = (value: string, env: NodeJS.ProcessEnv): string => {
  return value.replace(
    /%%|%([^%]+)%|\$\{([^}]+)\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (match, percent, braced, plain) => {
      if (match === '%%') return '%';
      const name = String(percent ?? braced ?? plain);
      return env[name] ?? match;
    },
  );
};

const globMatches = async (pattern: string, cwd: string): Promise<string[]> => {
  if (!/[*?[]/.test(pattern)) {
    return [];
  }
  try {
    const matches: string[] = [];
    for await (const match of glob(pattern, { cwd })) {
      matches.push(match);
    }
    return matches;
  } catch {
    return [];
  }
};
