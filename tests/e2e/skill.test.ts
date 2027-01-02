import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

import { execa } from 'execa';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const skill = join(root, 'skills/simple-csv-tools');
const { bin } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  bin: Record<string, string>;
};

type Example = { title: string; language: string; code: string; output?: string };

/** Reads `sh` and `ts` blocks with the `text` block that shows their output. */
const examples = (file: string): Example[] => {
  const text = readFileSync(join(skill, file), 'utf8');
  const blocks = text.matchAll(/```(sh|ts)\n([\s\S]*?)\n```(?:\n\n```text\n([\s\S]*?)\n```)?/g);
  return [...blocks].map((block) => ({
    title:
      text
        .slice(0, block.index)
        .match(/^#+ (.+)$/gm)
        ?.at(-1)
        ?.replace(/^#+ /, '') ?? file,
    language: block[1],
    code: block[2],
    output: block[3],
  }));
};

/** Generated SQL has spaces at line ends, which an editor removes from Markdown. */
const withoutLineEndSpaces = (text: string): string => text.replace(/ +$/gm, '');

describe.skipIf(process.platform === 'win32')('agent skill examples', () => {
  let directory: string;
  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), 'simple-csv-skill-'));
    mkdirSync(join(directory, 'bin'));
    for (const [name, path] of Object.entries(bin)) {
      const shim = join(directory, 'bin', name);
      await writeFile(shim, `#!/bin/sh\nexec "${process.execPath}" "${join(root, path)}" "$@"\n`);
      chmodSync(shim, 0o755);
    }
  });
  afterAll(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  const run = async ({ language, code }: Example, cwd: string) => {
    if (language === 'sh') {
      const path = `${join(directory, 'bin')}${delimiter}${process.env.PATH ?? ''}`;
      return execa('sh', ['-c', code], { cwd, env: { PATH: path }, reject: false });
    }
    mkdirSync(join(cwd, 'node_modules'));
    symlinkSync(root, join(cwd, 'node_modules/simple-csv-tools'), 'dir');
    await writeFile(join(cwd, 'example.mts'), code);
    return execa(process.execPath, ['example.mts'], { cwd, reject: false });
  };

  it('runs the blocks of the main file in order', async () => {
    const cwd = mkdtempSync(join(directory, 'main-'));
    const blocks = examples('SKILL.md');
    expect(blocks.length).toBeGreaterThan(2);
    for (const example of blocks) {
      const result = await run(example, cwd);
      expect(result.exitCode, `${example.code}\n${result.stderr}`).toBe(0);
      expect(withoutLineEndSpaces(result.stdout), example.code).toBe(example.output);
    }
  });

  it.each(
    ['references/recipes.md', 'references/library.md'].flatMap((file) =>
      examples(file).map((example): [string, string, Example] => [file, example.title, example]),
    ),
  )('%s: %s', async (_file, _title, example) => {
    const result = await run(example, mkdtempSync(join(directory, 'example-')));
    expect(result.exitCode, result.stderr).toBe(0);
    expect(withoutLineEndSpaces(result.stdout)).toBe(example.output);
  });
});
