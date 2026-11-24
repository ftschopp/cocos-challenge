import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['node_modules/', '.serverless/', '.esbuild/', 'coverage/'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  prettier,
  {
    languageOptions: { globals: globals.node },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/consistent-type-definitions': ['error', 'type'],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.\\./',
              message: 'Use the @/ (src) or @test/ (test) alias instead of a ../ import.',
            },
          ],
        },
      ],
    },
  },
  {
    // Handlers get persistence injected by their function's lambda.ts, and share
    // code only through domain/, db/ and lib/. The typescript-eslint version can
    // allow type imports.
    files: ['src/functions/*/handler.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/db/**', '!@/db/limits', 'typeorm', 'pg'],
              allowTypeImports: true,
              message: 'Handlers only import types from persistence; lambda.ts injects the code.',
            },
            {
              group: ['@/functions/**'],
              message: "Don't import another function; share the code through domain/ or lib/.",
            },
          ],
        },
      ],
    },
  },
);
