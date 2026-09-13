import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import prettier from 'eslint-config-prettier';
import globals from 'globals';

/**
 * Flat config for the whole workspace.
 *
 * Type-aware linting is deliberately off: `pnpm typecheck` runs the real
 * compiler over every package, so duplicating that through the linter would only
 * make `pnpm lint` slow and the tsconfig plumbing fragile. The rules below are
 * the ones tsc does not cover.
 */
export default tseslint.config(
  {
    ignores: ['**/dist/**', '**/out/**', '**/node_modules/**', '**/*.d.ts'],
  },

  js.configs.recommended,
  ...tseslint.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],

      // Kiku-specific bans. These are the privacy rules expressed as lint errors
      // so that a violation fails CI rather than depending on review.
      'no-restricted-globals': [
        'error',
        {
          name: 'MediaRecorder',
          message:
            'Kiku must never record audio. Classify frames in memory and release them instead.',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='MediaRecorder']",
          message: 'Kiku must never record audio.',
        },
        {
          selector: "MemberExpression[property.name='webkitSpeechRecognition']",
          message: 'Kiku does not transcribe speech. It reports that speech is present, no more.',
        },
        {
          selector: "NewExpression[callee.name='SpeechRecognition']",
          message: 'Kiku does not transcribe speech.',
        },
      ],
    },
  },

  {
    files: ['**/*.tsx'],
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },

  {
    // Config files run in Node and legitimately touch the filesystem.
    files: ['**/*.config.{js,ts,mjs}', 'scripts/**/*.mjs'],
    languageOptions: { globals: globals.node },
    rules: { 'no-console': 'off' },
  },

  prettier,
);
