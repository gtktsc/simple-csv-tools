import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import config from '../../eslint.config.mjs';

let fixtureRoot;
let eslint;

beforeAll(async () => {
  fixtureRoot = await realpath(await mkdtemp(join(tmpdir(), 'simple-csv-lint-')));
  await mkdir(join(fixtureRoot, 'src', 'services'), { recursive: true });
  await mkdir(join(fixtureRoot, 'src', 'helpers'), { recursive: true });
  await mkdir(join(fixtureRoot, 'tests'), { recursive: true });
  await writeFile(join(fixtureRoot, 'package.json'), '{"type":"module"}');
  await writeFile(
    join(fixtureRoot, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        paths: { '@services/*': ['./src/services/*.ts'] },
      },
      include: ['src/**/*.ts', 'tests/**/*.ts'],
    }),
  );
  await Promise.all([
    writeFile(join(fixtureRoot, 'src/services/example.ts'), 'export {};'),
    writeFile(join(fixtureRoot, 'src/helpers/example.ts'), 'export {};'),
    writeFile(join(fixtureRoot, 'tests/example.test.ts'), 'export {};'),
    writeFile(
      join(fixtureRoot, 'src/services/cycle-a.ts'),
      "import { second } from './cycle-b.js';\nexport const first = () => second();\n",
    ),
    writeFile(
      join(fixtureRoot, 'src/services/cycle-b.ts'),
      "import { first } from './cycle-a.js';\nexport const second = () => first();\n",
    ),
  ]);
  eslint = new ESLint({
    cwd: fixtureRoot,
    overrideConfigFile: true,
    overrideConfig: [
      ...config,
      {
        files: ['**/*.ts'],
        languageOptions: {
          parserOptions: {
            // Each lintText call needs current source and full types, even in CI.
            disallowAutomaticSingleRunInference: true,
            project: ['./tsconfig.json'],
            tsconfigRootDir: fixtureRoot,
          },
        },
      },
    ],
  });
});

afterAll(async () => {
  await rm(fixtureRoot, { force: true, recursive: true });
});

const reportedRules = async (code, filePath = 'src/services/example.ts') => {
  const results = await eslint.lintText(code, { filePath });
  const messages = results.flatMap(({ messages }) => messages);
  expect(messages.filter(({ fatal }) => fatal)).toEqual([]);
  return messages.map(({ ruleId }) => ruleId);
};

describe.each(['false', 'true'])('ESLint effective behavior (CI=%s)', (ci) => {
  beforeAll(() => {
    vi.stubEnv('CI', ci);
    vi.stubEnv('TSESTREE_SINGLE_RUN', undefined);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it('rejects unhandled promises and unsafe types in production', async () => {
    const rules = await reportedRules('const value: any = 1;\nPromise.resolve(value);\n');
    expect(rules).toContain('@typescript-eslint/no-explicit-any');
    expect(rules).toContain('@typescript-eslint/no-floating-promises');
  });

  it('rejects promises used as conditions and awaits of non-promises', async () => {
    const rules = await reportedRules(
      'export const check = async (): Promise<void> => {\nif (Promise.resolve(true)) await 1;\n};\n',
    );
    expect(rules).toContain('@typescript-eslint/no-misused-promises');
    expect(rules).toContain('@typescript-eslint/await-thenable');
  });

  it.each([
    ['src/helpers/example.ts', '@services/csv'],
    ['src/services/example.ts', '@cli/run'],
  ])('rejects upward imports from %s', async (filename, imported) => {
    const rules = await reportedRules(`import '${imported}';\n`, filename);
    expect(rules).toContain('no-restricted-imports');
  });

  it.each(['tests/example.test.ts', 'tests/example.test.mjs'])(
    'rejects focused tests in %s',
    async (filename) => {
      const rules = await reportedRules("it.only('example', () => {});\n", filename);
      expect(rules).toContain('no-restricted-properties');
    },
  );

  it('detects runtime cycles between TypeScript files', async () => {
    const results = await eslint.lintFiles(['src/services/cycle-a.ts']);
    expect(results.flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId))).toContain(
      'import-x/no-cycle',
    );
  });

  it('resolves TypeScript path aliases for import analysis', async () => {
    const effective = await eslint.calculateConfigForFile('src/services/example.ts');
    const resolver = effective.settings['import-x/resolver-next'][0];
    const root = resolve(import.meta.dirname, '../..');
    expect(resolver.resolve('@services/csv', join(root, 'src/index.ts'))).toEqual({
      found: true,
      path: join(root, 'src/services/csv.ts'),
    });
  });

  it('allows cohesive local types and concise internal documentation', async () => {
    const rules = await reportedRules(
      'export type Row = string[];\n\n/** Counts rows. */\nexport const count = (rows: Row[]): number => rows.length;\n',
    );
    expect(rules).toEqual([]);
  });

  it('checks parameter names in documentation that is provided', async () => {
    const rules = await reportedRules(
      '/** Counts rows.\n * @param {string[]} values - Rows to count.\n * @returns {number} Row count.\n */\nexport const count = (rows: string[]): number => rows.length;\n',
    );
    expect(rules).toContain('jsdoc/check-param-names');
  });
});
