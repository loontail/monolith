<script lang="ts">
  // The rows of a small diff (a permission card, a step of the transcript). A long file's diff is
  // windowed by Git's `DiffView`, which draws the same rows. Long lines scroll sideways, with their
  // tints. Rows come in pieces, so a diff of some hundred rows never takes a whole frame.
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import DiffRow from './DiffRow.svelte';
  import Pressable from './Pressable.svelte';
  import type { DiffRowsProps } from './types';

  let {
    rows,
    label,
    gutter = 'both',
    cap,
    text,
    onunfold,
    class: className,
    ...rest
  }: DiffRowsProps = $props();

  const t = i18n.t;
  /** Rows per frame. */
  const PIECE = 60;

  let all = $state(false);
  let shown = $derived(all || cap === undefined ? rows : rows.slice(0, cap));
  let cut = $derived(shown.length < rows.length);

  /** Wide enough for the longest number. */
  let digits = $derived(
    rows.reduce(
      (n, r) =>
        'old' in r ? Math.max(n, String(r.old ?? r.new ?? '').length, String(r.new ?? '').length) : n,
      0,
    ),
  );

  /** How many of the shown rows are in the page by now. */
  let mounted = $state(PIECE);
  $effect(() => {
    if (mounted >= shown.length) return;
    const frame = requestAnimationFrame(() => (mounted += PIECE));
    return () => cancelAnimationFrame(frame);
  });

  /** The height of the rows that are still to come, so nothing under them moves. */
  let coming = $derived(
    shown
      .slice(mounted)
      .reduce(
        (h, r) =>
          r.kind === 'fold' || r.kind === 'note' ? { ...h, px: h.px + 28 } : { ...h, lines: h.lines + 1 },
        {
          px: 0,
          lines: 0,
        },
      ),
  );
</script>

<div
  {...rest}
  role="group"
  aria-label={label}
  class={cn('overflow-x-auto', className)}
  style="--diff-gutter: max(24px, {digits}ch)"
>
  <div class="grid w-max min-w-full">
    {#each shown.slice(0, mounted) as row, i (i)}
      <DiffRow {row} {gutter} {text} onunfold={onunfold ? () => onunfold(i) : undefined} />
    {/each}
  </div>
  {#if coming.px + coming.lines > 0}
    <div style="height: calc({coming.px}px + {coming.lines} * var(--lh-code))"></div>
  {/if}
  {#if cut}
    <Pressable
      inset
      class="sticky left-0 flex h-7 w-full items-center border-t border-line px-[18px] text-left text-label text-faint over:bg-hover over:text-fg"
      onclick={() => (all = true)}
    >
      {t('ui.showAll')}
    </Pressable>
  {/if}
</div>
