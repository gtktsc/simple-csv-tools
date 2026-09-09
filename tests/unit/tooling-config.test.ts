import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import vitestConfig from '../../vitest.config.js';

type PackageMetadata = {
  scripts: Record<string, string>;
};

type TypeScriptConfig = {
  compilerOptions: Record<string, unknown>;
};

const root = resolve(import.meta.dirname, '../..');

const readJson = async <Value>(path: string): Promise<Value> =>
  JSON.parse(await readFile(resolve(root, path), 'utf8')) as Value;

const readText = async (path: string): Promise<string> => readFile(resolve(root, path), 'utf8');

describe('shared toolchain contracts', () => {
  it('uses the simple-ascii-chart Prettier contract', async () => {
    await expect(readJson('.prettierrc.json')).resolves.toEqual({
      printWidth: 100,
      singleQuote: true,
      trailingComma: 'all',
    });
  });

  it('keeps strict Node ESM TypeScript settings', async () => {
    const { compilerOptions } = await readJson<TypeScriptConfig>('tsconfig.json');

    expect(compilerOptions).toMatchObject({
      declaration: true,
      forceConsistentCasingInFileNames: true,
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      strict: true,
      target: 'ES2022',
    });
  });

  it('enforces chart-level coverage and emits a CI-compatible report', () => {
    expect(vitestConfig).toMatchObject({
      test: {
        coverage: {
          reporter: ['text', 'cobertura'],
          thresholds: {
            branches: 99,
            functions: 99,
            lines: 100,
            statements: 99,
          },
        },
      },
    });
  });

  it('uses one deterministic quality gate', async () => {
    const { scripts } = await readJson<PackageMetadata>('package.json');

    expect(scripts.check).toBe('npm run lint && npm test && npm run check-exports');
    expect(scripts.lint).toContain('prettier --check');
    expect(scripts.lint).toContain('tsc -p tsconfig.json --noEmit');
    expect(scripts.lint).toContain('eslint . --max-warnings 0');
    expect(scripts.test).toContain('tests/unit tests/integration');
    expect(scripts.test).toContain('--coverage.enabled');
    expect(scripts.test).toContain('npm run build');
    expect(scripts.test).toContain('tests/e2e');
    expect(scripts.test).toContain('scripts/test-bounded-memory.ts');
    expect(scripts['check-exports']).toBe('node --import tsx scripts/test-package.ts');
    expect(await readText('.github/workflows/ci.yml')).toContain('run: npm run check');
    expect(scripts.prepack).toContain('npm run build');
    expect(scripts.prepublishOnly).toBe('npm run check');
  });

  it('uses one snapshot command with explicit generation', async () => {
    const { scripts } = await readJson<PackageMetadata>('package.json');
    const script = await readText('scripts/generate-snapshot-baseline.ts');

    expect(scripts.snapshots).toBe('node --import tsx scripts/generate-snapshot-baseline.ts');
    expect(script).toContain("process.argv.includes('--generate')");
  });
});
