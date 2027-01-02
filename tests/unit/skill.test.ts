import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { VERSION } from '@package-version';
import { helpTextForCommand } from '@cli/help';
import { CLI_COMMANDS } from '@constants/commands';

import * as sql from '../../src/adapters/sql/index.js';
import * as convert from '../../src/convert.js';
import * as library from '../../src/index.js';
import { repoRoot } from '../helpers/run-command.js';

const skill = resolve(repoRoot, 'skills/simple-csv-tools');
const read = (path: string): string => readFileSync(join(skill, path), 'utf8');
const files = [
  'SKILL.md',
  ...readdirSync(join(skill, 'references')).map((name) => `references/${name}`),
];

describe('agent skill', () => {
  it('follows the Agent Skills specification', () => {
    const text = read('SKILL.md');
    const frontmatter = /^---\n([\s\S]+?)\n---\n/.exec(text)?.[1] ?? '';
    const field = (name: string): string =>
      new RegExp(`^${name}: (.+)$`, 'm').exec(frontmatter)?.[1] ?? '';
    expect(field('name')).toBe('simple-csv-tools');
    expect(field('description').length).toBeGreaterThan(100);
    expect(field('description').length).toBeLessThanOrEqual(1024);
    expect(field('compatibility').length).toBeLessThanOrEqual(500);
    // The whole file enters the context of an agent, so it has to stay short.
    expect(text.split('\n').length).toBeLessThanOrEqual(150);
  });

  it('links only to files that exist', () => {
    const links = files.flatMap((file) => [...read(file).matchAll(/\]\((?!https?:)([^)#]+)\)/g)]);
    expect(links.length).toBeGreaterThan(0);
    for (const [, target] of links) expect(files).toContain(target);
  });

  it.each(files)('names only commands, options, and functions that exist in %s', (file) => {
    const text = read(file);
    const help = CLI_COMMANDS.map((command) => helpTextForCommand(command)).join('\n');
    for (const [option] of text.matchAll(/(?<![\w-])--[a-z][a-z-]+/g)) {
      expect(help).toContain(option);
    }
    for (const [command] of text.matchAll(/simple-csv-(?!tools)[a-z0-9]+/g)) {
      expect(CLI_COMMANDS).toContain(command);
    }
    if (file !== 'references/library.md') return;
    const exported = Object.keys({ ...library, ...convert, ...sql });
    const rows = text.match(/^\|.*$/gm) ?? [];
    for (const [, name] of rows.join('\n').matchAll(/`([a-z]+[A-Z]\w+)`/g)) {
      expect(exported).toContain(name);
    }
  });

  it('publishes the plugin under the package version', () => {
    const plugin = JSON.parse(
      readFileSync(resolve(repoRoot, '.claude-plugin/plugin.json'), 'utf8'),
    ) as unknown;
    expect(plugin).toMatchObject({ name: 'simple-csv-tools', version: VERSION });
  });
});
