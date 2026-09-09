import { glob } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Applies shell-like home, environment, and glob expansion on Windows.
 *
 * Unmatched or invalid glob patterns preserve their expanded literal argument.
 *
 * @param {readonly string[]} argv - Raw Windows process arguments.
 * @param {object} options - Expansion environment.
 * @param {string} options.cwd - Working directory for glob matching.
 * @param {NodeJS.ProcessEnv} options.env - Environment-variable source.
 * @param {string} [options.home] - Injectable home directory override.
 * @returns {Promise<string[]>} Expanded arguments preserving source order.
 */
export const expandWindowsArguments = async (
  argv: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; home?: string },
): Promise<string[]> => {
  const output: string[] = [];
  for (const argument of argv) {
    const expanded = expandEnvironment(
      expandHome(argument, options.home ?? homedir()),
      options.env,
    );
    const matches = await globMatches(expanded, options.cwd);
    output.push(...(matches.length > 0 ? matches : [expanded]));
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
