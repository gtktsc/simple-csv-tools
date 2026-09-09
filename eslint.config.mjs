import { fileURLToPath } from 'node:url';

import js from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import { createNodeResolver, importX } from 'eslint-plugin-import-x';
import jsdoc from 'eslint-plugin-jsdoc';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const arrowOnlySyntax = [
  'error',
  {
    selector: 'FunctionDeclaration:not([generator=true])',
    message: 'Use a const arrow function instead of a function declaration.',
  },
  {
    selector:
      "FunctionExpression:not([generator=true]):not([parent.type='MethodDefinition']):not([parent.kind='get']):not([parent.kind='set'])",
    message: 'Use an arrow function instead of a function expression.',
  },
];

const importLayoutRules = {
  'import-x/newline-after-import': 'error',
  'import-x/order': [
    'error',
    {
      alphabetize: { caseInsensitive: true, order: 'asc' },
      distinctGroup: false,
      groups: ['builtin', 'external', 'internal', ['parent', 'sibling', 'index'], 'object', 'type'],
      'newlines-between': 'always',
      pathGroups: [
        {
          group: 'internal',
          pattern:
            '@{adapters,api,cli,constants,csv-types,examples,helpers,package-version,services}',
          position: 'before',
        },
        {
          group: 'internal',
          pattern: '@{adapters,api,cli,constants,csv-types,examples,helpers,services}/**',
          position: 'before',
        },
      ],
      pathGroupsExcludedImportTypes: ['builtin'],
    },
  ],
  'padding-line-between-statements': [
    'error',
    { blankLine: 'always', prev: '*', next: 'export' },
    { blankLine: 'always', prev: 'export', next: '*' },
    { blankLine: 'any', prev: 'export', next: 'export' },
  ],
  'sort-imports': [
    'error',
    {
      allowSeparatedGroups: true,
      ignoreCase: true,
      ignoreDeclarationSort: true,
      ignoreMemberSort: false,
    },
  ],
};

const commonRules = {
  ...importLayoutRules,
  eqeqeq: 'error',
  'import-x/no-cycle': ['error', { ignoreExternal: true }],
  'import-x/no-duplicates': 'error',
  'max-lines': ['error', { max: 600, skipBlankLines: true, skipComments: true }],
  'max-lines-per-function': ['error', { max: 300, skipBlankLines: true, skipComments: true }],
  'no-constant-binary-expression': 'error',
  'no-promise-executor-return': 'error',
  'no-restricted-properties': [
    'error',
    ...['describe', 'it', 'test'].map((object) => ({
      object,
      property: 'only',
      message: `${object}.only must not enter the test suite.`,
    })),
  ],
  'no-restricted-syntax': arrowOnlySyntax,
  'no-template-curly-in-string': 'error',
  'no-useless-assignment': 'error',
};

const parentRelativeImportPattern = {
  message: 'Use a configured @ alias instead of a parent-relative import.',
  regex: '^\\.\\./',
};

const restrictedImports = (...patterns) => [
  'error',
  {
    patterns: [parentRelativeImportPattern, ...patterns],
  },
];

export default tseslint.config(
  {
    ignores: ['dist/', '.tmp/', 'coverage/', 'node_modules/', 'tests/fixtures/'],
  },
  js.configs.recommended,
  prettierConfig,
  {
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    settings: {
      jsdoc: { mode: 'typescript' },
      'import-x/extensions': ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts'],
      'import-x/parsers': {
        '@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts'],
      },
      'import-x/resolver-next': [
        createNodeResolver({
          extensions: ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.json', '.node'],
          extensionAlias: {
            '.js': ['.ts', '.js'],
            '.mjs': ['.mts', '.mjs'],
            '.cjs': ['.cts', '.cjs'],
          },
          tsconfig: { configFile: fileURLToPath(new URL('./tsconfig.json', import.meta.url)) },
        }),
      ],
    },
  },
  {
    files: ['**/*.cjs', '**/*.mjs'],
    languageOptions: {
      globals: globals.node,
    },
    plugins: {
      'import-x': importX,
    },
    rules: commonRules,
  },
  ...tseslint.configs.strictTypeChecked.map((config) => ({
    ...config,
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
  })),
  {
    files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
    plugins: {
      'import-x': importX,
      jsdoc,
    },
    rules: {
      ...commonRules,
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/restrict-template-expressions': [
        'error',
        {
          allowNumber: true,
        },
      ],
      'jsdoc/require-description': 'error',
    },
  },
  {
    files: ['src/**/*.ts', 'tsdown.config.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.node,
      },
      parserOptions: {
        project: ['./tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'no-restricted-imports': restrictedImports(),
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/bin/**/*.ts', 'src/examples/**/*.ts', 'src/scripts/**/*.ts'],
    rules: {
      'jsdoc/check-param-names': 'error',
      'jsdoc/check-types': 'error',
    },
  },
  {
    files: ['src/**/*.ts'],
    ignores: ['src/examples/**/*.ts', 'src/scripts/**/*.ts'],
    rules: {
      complexity: ['error', 15],
      'max-lines': [
        'error',
        {
          max: 500,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      'max-lines-per-function': [
        'error',
        {
          max: 120,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
    },
  },
  {
    files: ['src/{constants,helpers,types}/**/*.ts'],
    rules: {
      'no-restricted-imports': restrictedImports({
        group: ['@adapters/**', '@api/**', '@cli/**', '@services/**'],
        message: 'Foundation modules cannot import higher architectural layers.',
      }),
    },
  },
  {
    files: ['src/services/**/*.ts'],
    rules: {
      'no-restricted-imports': restrictedImports({
        group: ['@adapters/**', '@api/**', '@cli/**'],
        message: 'Services cannot import adapters, API facades, or CLI modules.',
      }),
    },
  },
  {
    files: ['src/adapters/**/*.ts'],
    rules: {
      'no-restricted-imports': restrictedImports({
        group: ['@api/**', '@cli/**'],
        message: 'Adapters cannot import API facades or CLI modules.',
      }),
    },
  },
  {
    files: ['src/cli/**/*.ts'],
    rules: {
      'no-restricted-imports': restrictedImports({
        group: ['@api/**'],
        message: 'CLI modules call typed services and adapters, not API facades.',
      }),
    },
  },
  {
    files: ['tests/**/*.ts', 'scripts/**/*.ts', 'vitest.config.ts'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.node,
        ...globals.vitest,
      },
      parserOptions: {
        project: ['./tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      '@typescript-eslint/require-await': 'off',
      'max-lines': [
        'error',
        {
          max: 2000,
          skipBlankLines: true,
          skipComments: true,
        },
      ],
      'max-lines-per-function': 'off',
    },
  },
);
