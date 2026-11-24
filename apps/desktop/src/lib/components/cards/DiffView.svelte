<script lang="ts">
  // The proposed edit as a unified diff, built only from the request's strings (brief 8.4).
  // Big diffs never stall the window (CU-21): a section over DIFF_ROW_CAP rows opens
  // collapsed with its size, shows DIFF_ROW_CAP rows when opened and the rest only on "Show
  // all" (added a frame at a time), and an edit too big to compare on the main thread is
  // shown line by line until the worker's comparison replaces it. Hidden characters show as
  // tokens (BT-06).
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import { SvelteMap } from 'svelte/reactivity';
  import { DIFF_ROW_CAP, diffCounts, foldContext, type DiffLine, type EditDiff } from '$lib/cards/diff';
  import { refine } from '$lib/diff/refine';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from './VisibleText.svelte';

  let { diffs, collapseBig = true }: { diffs: EditDiff[]; collapseBig?: boolean } = $props();
  const t = i18n.t;

  /** Rows added per frame while "Show all" fills a section in (a frame stays under 50 ms). */
  const STEP = 300;

  // The worker's lines per edit (keyed by the texts, which copies of a diff share).
  const refined = new SvelteMap<object, DiffLine[]>();
  $effect(() => {
    for (const diff of diffs) {
      const source = diff.refine;
      if (!source || refined.has(source)) continue;
      void refine(diff).then((lines) => {
        if (lines) refined.set(source, lines);
      });
    }
  });

  let views = $derived(
    diffs.map((diff) => {
      const better = diff.refine ? refined.get(diff.refine) : undefined;
      const lines = better ?? diff.lines;
      return {
        diff,
        rows: foldContext(lines),
        counts: diffCounts(lines),
        plain: !better && diff.plain === true,
        comparing: !better && !!diff.refine,
      };
    }),
  );

  /** Opened sections (by index) and how many rows each shows. */
  let opened = $state<Record<number, boolean>>({});
  let limits = $state<Record<number, number>>({});

  function showAll(i: number, total: number): void {
    const grow = () => {
      const now = limits[i] ?? DIFF_ROW_CAP;
      if (now >= total) return;
      limits = { ...limits, [i]: Math.min(total, now + STEP) };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(grow);
      else limits = { ...limits, [i]: total };
    };
    grow();
  }
</script>

<div class="flex flex-col gap-2">
  {#each views as view, i (i)}
    {@const diff = view.diff}
    {@const big = view.rows.length > DIFF_ROW_CAP}
    {@const collapsed = collapseBig && big && !opened[i]}
    {@const shown = collapsed ? 0 : Math.min(view.rows.length, limits[i] ?? DIFF_ROW_CAP)}
    <section
      class="overflow-hidden rounded-lg border border-border bg-background"
      data-diff-rows={view.rows.length}
      data-diff-shown={shown}
    >
      <header
        class="flex items-center gap-2 border-b border-border bg-hover px-3 py-1.5 text-[12px] text-muted-foreground"
      >
        {#if diff.whole}<FilePlus class="size-3.5 shrink-0" />{:else}<FilePen
            class="size-3.5 shrink-0"
          />{/if}
        <span
          class="min-w-0 flex-1 truncate font-mono text-body select-text [direction:rtl] text-left"
          title={diff.file}
        >
          <bdi><VisibleText text={diff.file || t('card.diff.noFile')} /></bdi>
        </span>
        {#if diff.index !== null}<span class="shrink-0">{t('card.diff.edit', { n: diff.index })}</span>{/if}
        {#if diff.replaceAll}<span class="shrink-0 text-state-attention">
            {t('card.diff.replaceAll')}
          </span>{/if}
        {#if diff.whole}<span class="shrink-0">{t('card.diff.whole')}</span>{/if}
        <span class="shrink-0 font-mono tabular-nums">
          <span class="text-state-done">+{view.counts.added}</span>
          <span class="text-state-error">−{view.counts.removed}</span>
        </span>
      </header>
      {#if view.plain}
        <p class="border-b border-border px-3 py-1 text-[11.5px] text-faint" data-diff-plain>
          {view.comparing ? t('card.diff.comparing') : t('card.diff.plain')}
        </p>
      {/if}
      {#if collapsed}
        <button
          type="button"
          class="flex w-full items-center px-3 py-2 text-left text-[12px] text-muted-foreground hover:bg-hover hover:text-foreground"
          onclick={() => (opened = { ...opened, [i]: true })}
          data-diff-open
        >
          {t('card.diff.show', { count: view.rows.length })}
        </button>
      {:else}
        <div class="max-h-80 overflow-auto py-1 font-mono text-[12px] leading-[1.55] select-text">
          {#each view.rows.slice(0, shown) as row, r (r)}
            {#if row.kind === 'gap'}
              <div class="px-3 py-0.5 text-[11.5px] text-faint">
                {t('card.diff.unchanged', { count: row.count })}
              </div>
            {:else}
              <div
                class={[
                  'flex min-w-max',
                  row.kind === 'add' && 'bg-state-done/10 text-foreground',
                  row.kind === 'del' && 'bg-state-error/10 text-body',
                  row.kind === 'context' && 'text-muted-foreground',
                ]}
              >
                <span
                  class={[
                    'w-6 shrink-0 text-center select-none',
                    row.kind === 'add' && 'text-state-done',
                    row.kind === 'del' && 'text-state-error',
                  ]}
                  aria-hidden="true"
                >
                  {row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : ' '}
                </span>
                <span class="pr-3 whitespace-pre"><VisibleText text={row.text || ' '} /></span>
              </div>
            {/if}
          {/each}
        </div>
        {#if shown < view.rows.length}
          <div class="flex items-center gap-3 border-t border-border px-3 py-1.5 text-[11.5px]">
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground"
              onclick={() => showAll(i, view.rows.length)}
              data-diff-show-all
            >
              {t('card.diff.showAll', { count: view.rows.length })}
            </button>
            <span class="text-faint tabular-nums">
              {t('card.diff.shownOf', { shown, count: view.rows.length })}
            </span>
          </div>
        {/if}
      {/if}
    </section>
  {/each}
</div>
