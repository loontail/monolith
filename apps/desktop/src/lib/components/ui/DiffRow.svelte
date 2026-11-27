<script lang="ts" module>
  // Plain strings: some hundred rows come at once.
  const ROW =
    'relative focus-inset flex h-(--lh-code) items-center gap-2.5 px-[18px] font-mono text-code whitespace-pre';
  const ROOT = {
    context: `${ROW} text-fg`,
    add: `${ROW} bg-diff-add text-fg`,
    del: `${ROW} bg-diff-del text-fg`,
    hunk: `${ROW} bg-diff-hunk text-faint`,
  };
  /**
   * The numbers are faint, and muted on the tints, where faint is under 4.5:1 on a card
   * (design-system.md 2.3: 6.9 and 5.6).
   */
  const NUMBER = {
    context: 'w-(--diff-gutter,24px) shrink-0 text-right text-faint tabular-nums select-none',
    add: 'w-(--diff-gutter,24px) shrink-0 text-right text-muted tabular-nums select-none',
    del: 'w-(--diff-gutter,24px) shrink-0 text-right text-muted tabular-nums select-none',
  };
  const FOLD = 'focus-inset flex h-7 items-center border-y border-line px-[18px] text-label text-faint';
  /** Where the numbers do not say it, and where the tint is taken away. */
  const SIGN = {
    both: 'sr-only forced-colors:not-sr-only forced-colors:w-2 forced-colors:shrink-0 select-none',
    none: 'w-2 shrink-0 text-muted select-none',
  };
</script>

<script lang="ts">
  // One row of a diff (design-system.md 2.10): as drawn, plain text on its tint, the numbers at the
  // left. What was added and removed is also said, and shown as a sign where there are no numbers.
  import { i18n } from '$lib/i18n/index.svelte';
  import Pressable from './Pressable.svelte';
  import type { DiffRowProps } from './types';

  let { row, gutter = 'both', selected = false, text, onunfold }: DiffRowProps = $props();

  const t = i18n.t;
</script>

{#if row.kind === 'fold' && onunfold}
  <!-- As wide as what is seen of long lines (`@container` of the list). -->
  <div class="border-y border-line">
    <Pressable
      inset
      class="sticky left-0 flex h-[26px] w-full max-w-[100cqw] items-center px-[18px] text-left text-label text-faint over:bg-hover over:text-fg"
      onclick={onunfold}
    >
      {row.text ?? t('ui.showMore')}
    </Pressable>
  </div>
{:else if row.kind === 'fold'}
  <div class={FOLD}>{row.text}</div>
{:else if row.kind === 'note'}
  <div class="focus-inset flex h-7 items-center px-[18px] text-label text-muted">{row.text}</div>
{:else}
  <div class={ROOT[row.kind]} data-diff={row.kind} aria-current={selected ? 'true' : undefined}>
    {#if selected}<span class="absolute inset-y-0 left-0 w-[3px] bg-fg" aria-hidden="true"></span>{/if}
    {#if 'old' in row}
      {#if gutter === 'both' || gutter === 'old'}
        <span class={NUMBER[row.kind]} aria-hidden="true" data-diff-number="old">{row.old ?? ''}</span>
      {/if}
      {#if gutter === 'both' || gutter === 'new'}
        <span class={NUMBER[row.kind]} aria-hidden="true" data-diff-number="new">{row.new ?? ''}</span>
      {/if}
      {#if row.kind !== 'context'}
        <span class={SIGN[gutter === 'none' ? 'none' : 'both']}>
          <span aria-hidden="true">{row.kind === 'add' ? '+' : '−'}</span><span class="sr-only">
            {row.kind === 'add' ? t('ui.status.added') : t('ui.status.removed')}
          </span>
        </span>
      {:else if gutter === 'none'}
        <span class="w-2 shrink-0 select-none"></span>
      {/if}
    {/if}
    <span class="select-text">
      {#if text}{@render text(row.text)}{:else}{row.text}{/if}
    </span>
  </div>
{/if}
