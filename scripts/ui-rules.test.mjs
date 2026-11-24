// The design system's lint rule `monolith/ui-tokens` (apps/desktop/eslint-rules/ui.js;
// docs/design/redesign/design-system.md 5.8), through ESLint with the app's parsers.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const app = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps', 'desktop');
const require = createRequire(join(app, 'package.json'));
const load = async (path) => (await import(pathToFileURL(path).href)).default;

const { Linter } = require('eslint');
const svelte = await load(require.resolve('eslint-plugin-svelte'));
const ts = await load(require.resolve('typescript-eslint'));
const rules = await load(join(app, 'eslint-rules', 'ui.js'));

const linter = new Linter({ configType: 'flat' });
const config = [
  ...svelte.configs.base,
  { files: ['**/*.ts'], languageOptions: { parser: ts.parser } },
  { files: ['**/*.svelte'], languageOptions: { parserOptions: { parser: ts.parser } } },
  {
    files: ['**/*.svelte', '**/*.ts'],
    plugins: { monolith: rules },
    rules: { 'monolith/ui-tokens': 'error' },
  },
];
/** What the rule says about a source: the message ids, in order. */
function found(source, filename = 'x.svelte') {
  const messages = linter.verify(source, config, { filename });
  for (const m of messages) assert.ok(m.ruleId === 'monolith/ui-tokens', `${filename}: ${m.message}`);
  return messages.map((m) => m.messageId);
}
const inClass = (classes) => found(`<p class="${classes}">x</p>`);

test('the new names pass', () => {
  assert.deepEqual(
    inClass(
      'surface-card text-caption text-muted hover:bg-hover border-line-strong bg-attention-fill/8 ring-error/50 ' +
        'rounded-sm rounded-t-md z-pop shadow-pop bg-diff-add text-code text-hero max-w-[420px] p-[3px] ' +
        'data-[state=open]:animate-in ease-standard-not duration grid-cols-[auto_1fr] transition-colors',
    ),
    [],
  );
});

test('fixed colours do not pass, whatever their variants and shape', () => {
  for (const name of [
    'bg-white',
    'text-black',
    'border-white/10',
    'hover:bg-white/[0.06]',
    'bg-red-500',
    'dark:text-zinc-400/60',
    'text-[#a3a3a3]',
    'bg-[rgb(245_165_36/0.08)]',
    'bg-[color-mix(in_srgb,red_18%,transparent)]',
    'data-[x=y]:border-[hsl(1_2%_3%)]',
    '!bg-black',
  ])
    assert.deepEqual(inClass(name), ['colour'], name);
  // A mask's black is no colour of the page.
  assert.deepEqual(inClass('[mask-image:linear-gradient(to_right,black_50%,transparent)]'), []);
});

test('names from before the redesign do not pass', () => {
  for (const name of [
    'text-foreground',
    'bg-background/60',
    'border-border',
    'divide-border-strong',
    'text-muted-foreground',
    'focus:border-ring',
    'bg-ring/40',
    'bg-code',
    'bg-code-head',
    'text-state-error',
    'data-[variant=destructive]:bg-destructive/10',
    'eyebrow',
    'shadow-popover',
  ])
    assert.deepEqual(inClass(name), ['old'], name);
});

test('sizes, radii, layers, times and shadows have names', () => {
  for (const name of ['text-[12px]', 'text-[0.92em]', 'text-sm', 'text-xs/5', 'hover:text-2xl'])
    assert.deepEqual(inClass(name), ['size'], name);
  for (const name of ['rounded-[5px]', 'rounded-t-[4px]', 'rounded-2xl', 'rounded px-2'])
    assert.deepEqual(inClass(name), ['radius'], name);
  for (const name of ['z-50', 'z-[60]', '-z-10']) assert.deepEqual(inClass(name), ['layer'], name);
  for (const name of ['duration-150', 'ease-[cubic-bezier(0,0,1,1)]']) assert.deepEqual(inClass(name), ['motion'], name);
  for (const name of ['shadow-lg', 'shadow-[0_1px_0_red]', 'drop-shadow-md'])
    assert.deepEqual(inClass(name), ['shadow'], name);
});

test('classes in expressions and in scripts are read too', () => {
  assert.deepEqual(found(`<script lang="ts">let on = true;</script><p class={['p-1', on && 'bg-white']}>x</p>`), ['colour']);
  assert.deepEqual(found('<p class={`p-1 ${"text-[11px]"} z-20`}>x</p>'), ['size', 'layer']);
  assert.deepEqual(found(`<script>const box = 'rounded border p-1';</script>`), ['radius']);
  assert.deepEqual(found(`export const box = 'h-6 bg-input';`, 'x.ts'), ['old']);
  // A single word of a script is a word: `rounded` may be a name.
  assert.deepEqual(found(`export const shape = 'rounded';`, 'x.ts'), []);
  assert.deepEqual(found(`<Thing triggerClass="text-white" title="bg-white is a class" />`), ['colour']);
});

test('a component holds no colour values', () => {
  assert.deepEqual(found(`<path fill="#ff0000" />`), ['hex']);
  assert.deepEqual(found(`<script>const c = '#a3a3a3cc';</script>`), ['hex']);
  assert.deepEqual(found(`<p>x</p><style>p { color: #c42b1c; }</style>`), ['hex']);
  // Text with a hash, an id, a colour in a module: fine.
  assert.deepEqual(found(`<a href="#top">Issue #123456 is text</a>`), []);
  assert.deepEqual(found(`export const c = '#a3a3a3';`, 'x.ts'), []);
});

test('no text under 12 px', () => {
  assert.deepEqual(found(`<p style:font-size="11px">x</p>`), ['small']);
  assert.deepEqual(found(`<p style="font-size: 11.5px">x</p>`), ['small']);
  assert.deepEqual(found(`<p>x</p><style>p { font-size: 9px; } q { font-size: 12px; }</style>`), ['small']);
  assert.deepEqual(found(`export const theme = { '.a': { fontSize: '11.5px' }, b: { fontSize: 10 } };`, 'x.ts'), [
    'small',
    'small',
  ]);
  assert.deepEqual(found(`export const theme = { '.a': { fontSize: '12px' }, b: { fontSize: 'var(--fs-code)' } };`, 'x.ts'), []);
});
