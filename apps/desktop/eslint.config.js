import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import { readFileSync } from 'node:fs';
import ts from 'typescript-eslint';
import { NO_INVOKE, PRIMITIVES_ONLY } from './eslint-rules/primitives.js';
import uiRules from './eslint-rules/ui.js';
import svelteConfig from './svelte.config.js';

/** Components that still draw controls of their own; an area that rewrites one takes it out. */
const debt = JSON.parse(readFileSync(new URL('./ui-debt.json', import.meta.url), 'utf8')).files;

export default defineConfig(
  {
    ignores: [
      'build/',
      '.svelte-kit/',
      'src-tauri/',
      'node_modules/',
      'src-viewers/dist/',
      'src/lib/ipc/bindings.ts',
    ],
  },
  js.configs.recommended,
  ts.configs.strict,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  {
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
        svelteConfig,
      },
    },
  },
  {
    files: ['*.config.js', 'scripts/**/*.mjs', 'src-viewers/scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    rules: {
      // Brief 9.2: the UI renders hostile content; never inject HTML.
      'svelte/no-at-html-tags': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      // Typed IPC only through the generated bindings (src/lib/ipc/bindings.ts).
      'no-restricted-imports': ['error', { paths: [NO_INVOKE] }],
    },
  },
  {
    // The design system (docs/design/redesign/design-system.md 5.8): tokens only, no exceptions
    // but the dev mocks and the generated bindings.
    files: ['src/**/*.{svelte,ts}'],
    ignores: ['src/lib/dev/mocks/**', 'src/lib/ipc/bindings.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-tokens': 'error' },
  },
  {
    // Primitives only. The primitives themselves and the gallery of them are free, and so are the
    // files that wait for their area's rewrite (ui-debt.json, scripts/ui-debt.test.mjs).
    files: ['src/**/*.svelte'],
    ignores: ['src/lib/components/ui/**', 'src/lib/dev/**', ...debt],
    plugins: { monolith: uiRules },
    rules: PRIMITIVES_ONLY,
  },
  {
    // Tests feed hostile links on purpose.
    files: ['**/*.test.ts'],
    rules: { 'no-script-url': 'off' },
  },
);
