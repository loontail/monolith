// The design system's lint: the app's rules of the UI (apps/desktop/eslint-rules), held over the
// tokens, the kit and the stories, and one of its own: the package never reaches into the app.
import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';
import cssParser from '../../apps/desktop/eslint-rules/css.js';
import uiRules from '../../apps/desktop/eslint-rules/ui.js';
import svelteConfig from './svelte.config.js';

/** The app's modules, by its alias or by its folder. */
const APP = [
  {
    group: ['$lib', '$lib/*'],
    message: 'The design system never imports the app: take what it needs as a prop.',
  },
  { regex: '(^|/)apps/', message: 'The design system never imports the app: take what it needs as a prop.' },
];

export default defineConfig(
  { ignores: ['node_modules/', 'storybook-static/'] },
  js.configs.recommended,
  ts.configs.strict,
  svelte.configs.recommended,
  prettier,
  svelte.configs.prettier,
  { languageOptions: { globals: { ...globals.browser } } },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { extraFileExtensions: ['.svelte'], parser: ts.parser, svelteConfig } },
  },
  {
    // Type information for the components only, as in the app.
    files: ['**/*.svelte'],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ['*.config.js', 'scripts/**/*.mjs', '.storybook/**/*.{js,ts}'],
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
    },
  },
  {
    // The kit, its tokens and its stories never import the app. The stories of the app's own
    // components (stories/app) show them as the app has them: they import it, as Storybook's own
    // config does for those.
    files: ['src/**', 'stories/**'],
    ignores: ['stories/app/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: APP }] },
  },
  {
    // Tokens only, no exceptions.
    files: ['src/**/*.{svelte,ts}', 'stories/**/*.{svelte,ts}', '.storybook/**/*.{svelte,ts}'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-tokens': 'error' },
  },
  {
    // Every colour lives in the palette. Free: the palette itself (tokens.css, its copy for
    // JavaScript, and the palette of identities, which the core keeps as well), the fixtures of the
    // tests, and tests. The stories are a gallery, as the app's (src/lib/dev): they may draw a
    // sample of their own.
    files: ['src/**/*.{svelte,ts,css}', '.storybook/**/*.{svelte,ts,css}'],
    ignores: [
      'src/styles/tokens.css',
      'src/base/palette.ts',
      'src/base/identity.ts',
      'src/fixtures/**',
      '**/*.test.ts',
    ],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-colours': 'error' },
  },
  {
    // Space, sizes and type by name. Free: the tokens themselves, and tests; the stories, a gallery,
    // may set the width a sample needs (a box too narrow for its words).
    files: ['src/**/*.{svelte,ts,css}', '.storybook/**/*.{svelte,ts,css}'],
    ignores: ['src/styles/tokens.css', '**/*.test.ts'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/ui-space': 'error' },
  },
  {
    // The primitives' own words that may not fit are cut with their ellipsis against them too.
    files: ['src/**/*.svelte'],
    plugins: { monolith: uiRules },
    rules: { 'monolith/cut-text': 'warn' },
  },
  {
    // A story's template is called with its args first and its context second: one that needs only
    // the context (what its `setup` read) names the args it does not use `_args`.
    files: ['stories/**/*.svelte'],
    rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] },
  },
  {
    // Tests feed hostile links on purpose.
    files: ['**/*.test.ts'],
    rules: { 'no-script-url': 'off' },
  },
  {
    // Stylesheets reach `monolith/ui-colours` as text (css.js).
    files: ['**/*.css'],
    languageOptions: { parser: cssParser },
  },
);
