import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '**/drizzle/**',
      'apps/web/vite.config.ts',
      'scripts/rtl-check.mjs',
      'apps/e2e/scripts/start-server.mjs',
      'apps/e2e/scripts/capture-readme.mjs',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'No floating point for money.',
        },
      ],
    },
  },
  {
    // No-floats guard (#137): core money paths never use float parsing, toFixed or float rounding. Modules that
    // legitimately use floats (a suggested payment, a 0-1 match score, display) are listed here on purpose.
    files: ['packages/core/src/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'packages/core/src/testkit.ts',
      'packages/core/src/loans.ts',
      'packages/core/src/matching.ts',
      'packages/core/src/recurring.ts',
      'packages/core/src/chart.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'No floating point for money.',
        },
        {
          selector: "CallExpression[callee.property.name='toFixed']",
          message: 'No toFixed in money paths. Use integer minor units.',
        },
        {
          selector:
            "CallExpression[callee.object.name='Math'][callee.property.name=/^(round|floor|ceil|trunc)$/]",
          message: 'No float rounding in money paths. Use bigint division helpers.',
        },
      ],
    },
  },
  {
    // Money rule on mobile (#431): amounts are integer minor units end to end, same as core.
    files: ['apps/mobile/src/**/*.ts', 'apps/mobile/app/**/*.tsx'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'No floating point for money.',
        },
        {
          selector: "CallExpression[callee.property.name='toFixed']",
          message: 'No toFixed in money paths. Use integer minor units.',
        },
        {
          selector:
            "CallExpression[callee.object.name='Math'][callee.property.name=/^(round|floor|ceil|trunc)$/]",
          message: 'No float rounding in money paths. Use bigint division helpers.',
        },
      ],
    },
  },
  {
    // CommonJS config files (Metro/Babel) run in Node and use require/module. Listed after the
    // TypeScript blocks so the rule off-switch wins for these files.
    files: ['apps/mobile/metro.config.js', 'apps/mobile/babel.config.js'],
    languageOptions: { sourceType: 'commonjs', globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // No fixed sleeps in tests: wait for a condition (expect.poll, locators, the test clock) instead.
    files: ['**/*.test.ts', '**/*.test.tsx', 'apps/e2e/tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='parseFloat']",
          message: 'No floating point for money.',
        },
        {
          selector: "CallExpression[callee.property.name='waitForTimeout']",
          message: 'No fixed sleeps in tests. Wait for a condition.',
        },
        {
          selector: "NewExpression[callee.name='Promise'] CallExpression[callee.name='setTimeout']",
          message: 'No fixed sleeps in tests. Wait for a condition or use the test clock.',
        },
      ],
    },
  },
);
