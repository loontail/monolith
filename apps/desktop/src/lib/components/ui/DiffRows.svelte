<script lang="ts">
  // The rows of a small diff (a permission card, a step of the transcript). A long file's diff is
  // windowed by Git's `DiffView`, which draws the same rows. Long lines scroll sideways, with their
  // tints. Rows come in pieces, so a diff of some hundred rows never takes a whole frame.
  import { tick } from 'svelte';
  import { LineWords } from '$lib/diff/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import DiffRow from './DiffRow.svelte';
  import Pressable from './Pressable.svelte';
  import { scrollStop } from './scroll';
  import type { DiffRowsProps } from './types';

  let {
    rows,
    label,
    gutter = 'both',
    cap,
    text,
    onunfold,
    class: className,
    style,
    ...rest
  }: DiffRowsProps = $props();

  const t = i18n.t;
  /** Rows per frame. */
  const PIECE = 40;

  let all = $state(false);
  let list = $state<HTMLElement>();
  let shown = $derived(all || cap === undefined ? rows : rows.slice(0, cap));
  let cut = $derived(shown.length < rows.length);
  /** The words that changed in each changed line, from the line it takes the place of. */
  let changes = $derived(new LineWords(rows));

  /** Wide enough for the longest number. */
  let digits = $derived(
    String(rows.reduce((n, r) => ('old' in r ? Math.max(n, r.old ?? 0, r.new ?? 0) : n), 0)).length,
  );

  /** How many of the shown rows are in the page by now. */
  let mounted = $state(PIECE);
  $effect(() => {
    if (mounted >= shown.length) return;
    const frame = requestAnimationFrame(() => (mounted += PIECE));
    return () => cancelAnimationFrame(frame);
  });

  /** The button goes, and the focus to the first of the rows that come in its place. */
  async function showAll(): Promise<void> {
    const from = shown.length;
    all = true;
    await tick();
    const row = list?.children[from];
    const to = row?.querySelector('button') ?? row;
    if (!(to instanceof HTMLElement)) return;
    if (to === row) {
      to.tabIndex = -1;
      to.addEventListener('blur', () => to.removeAttribute('tabindex'), { once: true });
    }
    to.focus({ preventScroll: true });
  }

  /** The height of the rows that are still to come, so nothing under them moves. */
  let coming = $derived.by(() => {
    const rest = shown.slice(mounted);
    const low = rest.filter((r) => r.kind === 'fold' || r.kind === 'note').length;
    return rest.length === 0 ? null : `calc(${low * 28}px + ${rest.length - low} * var(--lh-code))`;
  });
</script>

<div
  {...rest}
  role="group"
  aria-label={label}
  class={cn('@container overflow-x-auto focus-inset', className)}
  {@attach scrollStop}
  style="--diff-gutter: max(24px, {digits}ch); {style ?? ''}"
>
  <div bind:this={list} class="w-max min-w-full">
    {#each shown.slice(0, mounted) as row, i (i)}
      <DiffRow
        {row}
        {gutter}
        {text}
        changed={changes.of(i)}
        onunfold={onunfold ? () => onunfold(i) : undefined}
      />
    {/each}
  </div>
  {#if coming}<div style="height: {coming}"></div>{/if}
  {#if cut}
    <Pressable
      inset
      class="sticky left-0 flex h-7 w-full items-center border-t border-line px-[18px] text-left text-label text-faint over:bg-hover over:text-fg"
      onclick={showAll}
    >
      {t('ui.showAll')}
    </Pressable>
  {/if}
</div>
