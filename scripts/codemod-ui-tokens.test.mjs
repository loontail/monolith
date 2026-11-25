// The redesign's codemod (scripts/codemods/ui-tokens.mjs; docs/design/redesign/design-system.md
// 5.9). Goes with it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rewriteClasses, rewriteSource } from './codemods/ui-tokens.mjs';

const is = (from, to) => assert.equal(rewriteClasses(from), to);

test('colours, with their variants and opacity', () => {
  is('text-muted-foreground hover:text-foreground', 'text-muted hover:text-fg');
  is('text-body bg-hover text-faint', 'text-nav bg-hover text-faint');
  is('bg-background hover:bg-background bg-background/60', 'surface-ground hover:bg-ground bg-ground/60');
  is('bg-sidebar bg-card bg-popover bg-code-head bg-card/95', 'surface-side surface-card surface-card surface-card bg-card/95');
  // The old `muted` is a ground, the new one a text colour.
  is('bg-muted bg-muted/40 bg-muted-foreground', 'bg-selected bg-selected/40 bg-muted');
  is('border-border-strong divide-border ring-border outline-border-strong', 'border-line-strong divide-line ring-line outline-line-strong');
  is('text-state-attention bg-state-attention/8 border-state-attention/40', 'text-attention bg-attention-fill/8 border-attention-fill/40');
  is('bg-destructive/12 text-destructive border-state-error', 'bg-error-fill/12 text-error border-error');
  is('focus:border-ring focus-visible:border-foreground/50 hover:bg-ring/40 ring-ring', 'focus:border-fg focus-visible:border-fg hover:bg-line-strong ring-primary');
  is("[&_svg:not([class*='text-'])]:text-muted-foreground", "[&_svg:not([class*='text-'])]:text-muted");
  is('accent-foreground border-t-foreground/70', 'accent-primary border-t-fg/70');
  is('bg-[var(--state-done)] text-[var(--state-error)]', 'bg-ok-fill text-error');
});

test('sizes, radii, layers and times, each string in one pass', () => {
  is('text-[8.5px] text-[11.5px] text-[12.5px] text-[13.5px] text-[17px] text-[22px]', 'text-caption text-caption text-label text-base text-title text-page');
  is('font-mono text-[12.5px]', 'font-mono text-code');
  is('rounded-xl rounded-md rounded rounded-[5px] rounded-sm', 'rounded-md rounded-sm rounded-xs rounded-xs rounded-sm');
  is('rounded-t-lg rounded-l-md rounded-full rounded-b-none', 'rounded-t-md rounded-l-sm rounded-full rounded-b-none');
  is('z-10 z-50 z-[60] z-[2]', 'z-sticky z-pop z-notice z-sticky');
  is('transition-colors duration-150 ease-standard p-1', 'transition-colors p-1');
  is('a shadow-popover b shadow-lg c', 'a shadow-pop b c');
  is('eyebrow tracking-normal text-faint', 'text-label text-faint');
  is('text-[18px] leading-7 font-semibold text-foreground', 'text-page text-fg');
});

test('what is not ours stays', () => {
  is('flex min-w-0 truncate text-center border-b-0 outline-offset-2 bg-transparent', 'flex min-w-0 truncate text-center border-b-0 outline-offset-2 bg-transparent');
  is('\n  grid gap-2\n  text-body\n', '\n  grid gap-2\n  text-nav\n');
});

test('only class strings of a component change', () => {
  const source = [
    '<script lang="ts">',
    "  // A rounded card with an eyebrow.",
    "  const box = 'h-6 rounded border border-border';",
    "  const word = 'rounded';",
    '</script>',
    '<p class="rounded-md text-body" title="text-body is the body">rounded text-body</p>',
    "<p class={['eyebrow', on && 'bg-input']} class:bg-sidebar={on}>x</p>",
    '<style>',
    '  p { color: var(--muted-foreground); }',
    '</style>',
  ].join('\n');
  const { code } = rewriteSource(source, 'x.svelte');
  assert.equal(
    code,
    [
      '<script lang="ts">',
      "  // A rounded card with an eyebrow.",
      "  const box = 'h-6 rounded-xs border border-line';",
      "  const word = 'rounded';",
      '</script>',
      '<p class="rounded-sm text-nav" title="text-body is the body">rounded text-body</p>',
      "<p class={['text-label', on && 'surface-card']} class:surface-side={on}>x</p>",
      '<style>',
      '  p { color: var(--fg-muted); }',
      '</style>',
    ].join('\n'),
  );
  // Again: nothing old is left, so no radius moves another step.
  assert.equal(rewriteSource(code, 'x.svelte').code, code);
});

test('a converted file is left alone, and what needs a hand is named', () => {
  const done = '<p class="rounded-md bg-muted surface-card text-code">x</p>';
  assert.equal(rewriteSource(done, 'x.svelte').code, done);
  const { left } = rewriteSource('<p class="text-body bg-white">x</p>\n<p class="shadow-[0_0_1px_red]">y</p>', 'x.svelte');
  assert.deepEqual(left, ['1: bg-white', '2: shadow-[0_0_1px_red]']);
  // The blue of function names was two things: a renamed file's letter, commits to push.
  const blue = '<p class="text-body text-[var(--syn-title)]">x</p>';
  assert.deepEqual(rewriteSource(blue, 'x.svelte'), {
    code: '<p class="text-nav text-[var(--syn-title)]">x</p>',
    left: ['1: var(--syn-title)'],
  });
  assert.equal(rewriteSource("export const c = 'text-body p-1';", 'x.ts').code, "export const c = 'text-nav p-1';");
});
