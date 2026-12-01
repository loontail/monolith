<script lang="ts" module>
  // Plain strings: some hundred rows come at once.
  const ROW =
    'relative focus-inset flex h-(--lh-code) items-center gap-2.5 px-[18px] font-mono text-code whitespace-pre';
  /**
   * Unchanged lines of plain text are quiet, of code in the text's colour as the editor draws them;
   * what changed is in the text's colour on its tint.
   */
  const ROOT = {
    context: `${ROW} text-faint`,
    code: `${ROW} text-fg`,
    add: `${ROW} bg-diff-add text-fg`,
    del: `${ROW} bg-diff-del text-fg`,
    hunk: `${ROW} bg-diff-hunk text-faint`,
  };
  /**
   * The numbers are faint, and muted on the tints, where faint is under 4.5:1 on a card
   * (muted: 6.9:1 in Black, 5.6:1 in Fog). A picked line's cell is filled to the row's edge.
   */
  const CELL = 'shrink-0 text-right tabular-nums select-none';
  const NUMBER = {
    context: `w-(--diff-gutter,24px) ${CELL} text-faint`,
    add: `w-(--diff-gutter,24px) ${CELL} text-muted`,
    del: `w-(--diff-gutter,24px) ${CELL} text-muted`,
    picked: `relative -ml-[18px] w-[calc(var(--diff-gutter,24px)+18px)] ${CELL} bg-selected text-fg`,
  };
  const FOLD = 'focus-inset flex h-7 items-center border-y border-line px-[18px] text-label text-faint';
  /** A token's colour; a comment on a tint is muted, its own colour is too faint there. */
  const tokenClass = (token: string, tinted: boolean) =>
    token === 'comment' && tinted ? 'text-muted' : `syn-${token}`;
  /** The sign of a change, in its colour, beside the number. */
  const SIGN = {
    add: 'w-2 shrink-0 text-change-add select-none',
    del: 'w-2 shrink-0 text-change-del select-none',
    context: 'w-2 shrink-0 select-none',
  };
</script>

<script lang="ts">
  // One row of a diff: as drawn, one column of numbers at the left (the new number, a removed line's
  // old one; a half of a split diff its side's), the sign of a change beside it, then the text: an
  // unchanged line quiet unless it is code, a changed one in the text's colour on its tint, every
  // line in its syntax colours where the view has them. A picked line has its number cell filled.
  // What was added and removed is also said in words.
  import { i18n } from '$lib/i18n/index.svelte';
  import Pressable from './Pressable.svelte';
  import type { DiffRowProps } from './types';

  let {
    row,
    gutter = 'both',
    selected = false,
    current = false,
    runs = null,
    code = false,
    text,
    onunfold,
  }: DiffRowProps = $props();

  const t = i18n.t;
</script>

{#snippet words(value: string)}{#if text}{@render text(value)}{:else}{value}{/if}{/snippet}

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
  <div
    class={row.kind === 'context' && code ? ROOT.code : ROOT[row.kind]}
    data-diff={row.kind}
    data-diff-picked={selected ? '' : undefined}
    aria-current={current || selected ? 'true' : undefined}
  >
    {#if selected}<span class="pointer-events-none absolute inset-0 bg-hover" aria-hidden="true"></span>{/if}
    {#if 'old' in row}
      {#if gutter !== 'none'}
        {@const side = gutter === 'both' ? (row.kind === 'del' ? 'old' : 'new') : gutter}
        <span class={selected ? NUMBER.picked : NUMBER[row.kind]} aria-hidden="true" data-diff-number={side}>
          {(side === 'old' ? row.old : row.new) ?? ''}
        </span>
      {/if}
      <span class={SIGN[row.kind]}>
        {#if row.kind !== 'context'}
          <span aria-hidden="true">{row.kind === 'add' ? '+' : '−'}</span><span class="sr-only">
            {row.kind === 'add' ? t('ui.status.added') : t('ui.status.removed')}
          </span>
        {/if}
      </span>
    {/if}
    <span class="relative select-text">
      {#if runs}
        {#each runs as run, i (i)}
          {#if run.token}<span class={tokenClass(run.token, row.kind !== 'context')}>
              {@render words(run.text)}
            </span>{:else}{@render words(run.text)}{/if}
        {/each}
      {:else}
        {@render words(row.text)}
      {/if}
    </span>
  </div>
{/if}
