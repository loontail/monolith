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
    // The design system: tokens only, no exceptions
    // but the dev mocks and the generated bindings.
    files: ['src/**/*.{svelte,ts}'],
    ignores: ['src/lib/dev/mocks/**', 'src/lib/ipc/bindings.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-tokens': 'error' },
  },
  {
    // Every colour lives in the palette: components, scripts and stylesheets, the viewer pages too,
    // name tokens. Free: the palette itself (tokens.css, its copy for JavaScript, and the palette of
    // identities, which the core keeps as well), the generated bindings, the dev mocks, the gallery
    // and its fixtures, and tests. The system colours of forced colours are no colours of ours.
    files: ['src/**/*.{svelte,ts,css}', 'src-viewers/**/*.{ts,css}'],
    ignores: [
      'src/styles/tokens.css',
      'src/lib/palette.ts',
      'src/lib/identity.ts',
      'src/lib/ipc/bindings.ts',
      'src/lib/dev/**',
      'src/lib/components/ui/fixtures/**',
      'src/lib/testing.ts',
      '**/*.test.ts',
    ],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-colours': 'error' },
  },
  {
    // Space, sizes and type by name (src/styles/tokens.css): components, scripts and stylesheets, the
    // viewer pages too. A warning while the tree moves to the tokens. Free: the tokens themselves,
    // the dev mocks and gallery, the generated bindings, and tests.
    files: ['src/**/*.{svelte,ts,css}', 'src-viewers/**/*.{ts,css}'],
    ignores: ['src/styles/tokens.css', 'src/lib/ipc/bindings.ts', 'src/lib/dev/**', '**/*.test.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-space': 'warn' },
  },
  {
    // Primitives only, without exceptions: only the primitives themselves and the gallery of them
    // are free.
    files: ['src/**/*.svelte'],
    ignores: ['src/lib/components/ui/**', 'src/lib/dev/**'],
    plugins: { monolith: uiRules },
    rules: PRIMITIVES_ONLY,
  },
  {
    // The primitives' own words that may not fit are cut with their ellipsis against them too.
    files: ['src/lib/components/ui/**/*.svelte'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/cut-text': 'warn' },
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
