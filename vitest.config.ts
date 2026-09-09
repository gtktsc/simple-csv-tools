import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

const sourcePath = (path: string): string =>
  fileURLToPath(new URL(`./src/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@adapters': sourcePath('adapters'),
      '@api': sourcePath('api'),
      '@cli': sourcePath('cli'),
      '@constants': sourcePath('constants'),
      '@helpers': sourcePath('helpers'),
      '@package-version': sourcePath('version.ts'),
      '@services': sourcePath('services'),
      '@csv-types': sourcePath('types'),
      '@examples': sourcePath('examples'),
    },
  },
  test: {
    coverage: {
      include: ['src/**/*.ts'],
      exclude: ['src/bin/**', 'src/examples/**', 'src/scripts/**', 'src/**/*.d.ts'],
      reporter: ['text', 'cobertura'],
      thresholds: {
        branches: 99,
        functions: 99,
        lines: 100,
        statements: 99,
      },
    },
    environment: 'node',
    globals: true,
    testTimeout: 120000,
    exclude: ['dist/**', '.tmp/**', 'node_modules/**'],
  },
});
