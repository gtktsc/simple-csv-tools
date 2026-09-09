import { defineConfig } from 'tsdown';

export default defineConfig({
  clean: true,
  dts: true,
  entry: ['src/index.ts', 'src/convert.ts', 'src/adapters/sql/index.ts', 'src/bin/*.ts'],
  fixedExtension: false,
  format: 'esm',
  root: 'src',
  sourcemap: true,
  target: 'node22.18',
});
