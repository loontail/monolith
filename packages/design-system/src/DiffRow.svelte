<script lang="ts" module>
  // Plain strings: some hundred rows come at once. Its sides: 18, or what its list sets (`--diff-side`).
  const ROW =
    'relative focus-inset flex h-(--lh-code) items-center gap-2.5 px-[var(--diff-side,var(--space-glyph))] font-mono text-code whitespace-pre';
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
   * (muted: 7.6:1 in Dusk, 5.6:1 in Fog). A picked line's cell is filled to the row's edge.
   */
  const CELL = 'shrink-0 text-right tabular-nums select-none';
  const NUMBER = {
    context: `w-(--diff-gutter,24px) ${CELL} text-faint`,
    add: `w-(--diff-gutter,24px) ${CELL} text-muted`,
    del: `w-(--diff-gutter,24px) ${CELL} text-muted`,
    picked: `relative -ml-[var(--diff-side,var(--space-glyph))] w-[calc(var(--diff-gutter,--spacing(6))+var(--diff-side,var(--space-glyph)))] ${CELL} bg-selected text-fg`,
  };
  const FOLD =
    'focus-inset flex h-7 items-center border-y border-line px-[var(--diff-side,var(--space-glyph))] text-label leading-font text-faint';
  /**
   * The words that changed: on the strong tint, in the text's colour (the syntax colours read on the
   * line's tint, not on the strong one).
   */
  const WORD = {
    add: 'rounded-2xs bg-diff-add-strong text-fg',
    del: 'rounded-2xs bg-diff-del-strong text-fg',
    context: '',
  };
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
  // line in its syntax colours where the view has them, the words that changed in a changed one on the
  // strong tint. A picked line has its number cell filled.
  // What was added and removed is also said in words.
  import { stretchesOf } from './base/diffWords';
  import { i18n } from '$lib/i18n/index.svelte';
  import Pressable from './Pressable.svelte';
  import type { DiffRowProps } from './types';

  let {
    row,
    gutter = 'both',
    selected = false,
    current = false,
    runs = null,
    changed = null,
    code = false,
    text,
    onunfold,
  }: DiffRowProps = $props();

  const t = i18n.t;
</script>

{#snippet words(value: string)}{#if text}{@render text(value)}{:else}{value}{/if}{/snippet}
{#snippet run(token: string | null, value: string)}{#if token}<span class="syn-{token}">
      {@render words(value)}
    </span>{:else}{@render words(value)}{/if}{/snippet}

{#if row.kind === 'fold' && onunfold}
  <!-- As wide as what is seen of long lines (`@container` of the list). -->
  <div class="border-y border-line">
    <Pressable
      inset
      class="sticky left-0 flex h-control-sm w-full max-w-[100cqw] items-center px-[var(--diff-side,var(--space-glyph))] text-left text-label leading-font text-faint over:bg-hover over:text-fg"
      onclick={onunfold}
    >
      {row.text ?? t('ui.showMore')}
    </Pressable>
  </div>
{:else if row.kind === 'fold'}
  <div class={FOLD}>{row.text}</div>
{:else if row.kind === 'note'}
  <div
    class="focus-inset flex h-7 items-center px-[var(--diff-side,var(--space-glyph))] text-label leading-font text-muted"
  >
    {row.text}
  </div>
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
      {#if 'old' in row && row.kind !== 'context' && changed?.length}
        {#each stretchesOf(row.text, runs, changed) as stretch, i (i)}
          {#if stretch.changed}<span class={WORD[row.kind]}>
              {#each stretch.runs as part, j (j)}{@render words(part.text)}{/each}
            </span>{:else}{#each stretch.runs as part, j (j)}{@render run(part.token, part.text)}{/each}{/if}
        {/each}
      {:else if runs}
        {#each runs as part, i (i)}{@render run(part.token, part.text)}{/each}
      {:else}
        {@render words(row.text)}
      {/if}
    </span>
  </div>
{/if}
