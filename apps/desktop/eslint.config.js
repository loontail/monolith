import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import cssParser from './eslint-rules/css.js';
import { NO_INVOKE, PRIMITIVES_ONLY } from './eslint-rules/primitives.js';
import uiRules from './eslint-rules/ui.js';
import svelteConfig from './svelte.config.js';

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
        extraFileExtensions: ['.svelte'],
        parser: ts.parser,
        svelteConfig,
      },
    },
  },
  {
    // Type information, for the components only. There svelte/no-unused-props says nothing
    // without it, svelte/require-store-reactive-access finds stores by it, and no-undef knows the
    // DOM's types from it. In a .ts or .svelte.ts file no rule here needs it (no-undef is off for
    // TypeScript; svelte/no-navigation-without-resolve would only let a value typed as a resolved
    // path through), and building it is most of the lint's time.
    files: ['**/*.svelte'],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ['*.config.js', 'scripts/**/*.mjs', 'src-viewers/scripts/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    rules: {
      // The UI renders hostile content; never inject HTML.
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
    // The design system's tokens only (@monolith/design-system, whose own config holds its sources to
    // the same rules), no exceptions but the dev mocks and the generated bindings.
    files: ['src/**/*.{svelte,ts}'],
    ignores: ['src/lib/dev/mocks/**', 'src/lib/ipc/bindings.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-tokens': 'error' },
  },
  {
    // Every colour lives in the palette (the design system's): components, scripts and stylesheets,
    // the viewer pages too, name tokens. Free: the generated bindings, the dev mocks, the gallery, and
    // tests. The system colours of forced colours are no colours of ours.
    files: ['src/**/*.{svelte,ts,css}', 'src-viewers/**/*.{ts,css}'],
    ignores: ['src/lib/ipc/bindings.ts', 'src/lib/dev/**', 'src/lib/testing.ts', '**/*.test.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-colours': 'error' },
  },
  {
    // Space, sizes and type by name (the design system's tokens): components, scripts and stylesheets,
    // the viewer pages too. Free: the dev mocks and gallery, the generated bindings, and tests.
    files: ['src/**/*.{svelte,ts,css}', 'src-viewers/**/*.{ts,css}'],
    ignores: ['src/lib/ipc/bindings.ts', 'src/lib/dev/**', '**/*.test.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-space': 'error' },
  },
  {
    // Primitives only (@monolith/design-system), without exceptions: only the gallery of them is free.
    files: ['src/**/*.svelte'],
    ignores: ['src/lib/dev/**'],
    plugins: { monolith: uiRules },
    rules: PRIMITIVES_ONLY,
  },
  {
    // Tests feed hostile links on purpose.
    files: ['**/*.test.ts'],
    rules: { 'no-script-url': 'off' },
  },
  {
    // Stylesheets reach `monolith/ui-colours` as text (eslint-rules/css.js).
    files: ['**/*.css'],
    languageOptions: { parser: cssParser },
  },
);
