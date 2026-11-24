<script lang="ts">
  // CSV and TSV as a grid (W3-06b; ide-program §2.3): the core sniffs the delimiter and
  // the header and pages the rows (`fs_table_page`, 1000 rows a read); only the rows in
  // view are in the page, so a file of millions of rows scrolls like a small one. Cells are
  // text; a cell or a row cut at the core's caps is marked in the footer.
  import { i18n } from '$lib/i18n/index.svelte';
  import type { TablePage } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { columnWidths, delimiterName, PAGE_ROWS, ROW_HEIGHT } from '$lib/workspace/table';
  import type { ViewerProps } from './types';

  let { root, target }: ViewerProps = $props();
  const t = i18n.t;

  let first = $state.raw<TablePage | null>(null);
  let failed = $state<string | null>(null);
  /** Pages by number (0-based, PAGE_ROWS rows each). */
  let pages = $state.raw<Record<number, string[][]>>({});
  let truncated = $state(false);
  let scrollTop = $state(0);
  let height = $state(400);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  const asked = new Set<number>();

  async function page(n: number): Promise<void> {
    if (asked.has(n)) return;
    asked.add(n);
    try {
      const r = await workspace.fsTablePage(root.id, target.path, n * PAGE_ROWS, PAGE_ROWS);
      if (r.status !== 'ok') {
        if (n === 0) failed = t('layout.viewer.failed');
        return;
      }
      if (n === 0) first = r.data as TablePage;
      if (r.data.truncated) truncated = true;
      pages = { ...pages, [n]: r.data.rows };
    } catch {
      asked.delete(n);
    }
  }

  $effect(() => {
    void page(0);
  });

  let total = $derived(first ? Number(first.totalRows) : 0);
  let widths = $derived(first ? columnWidths(first.header ?? null, first.rows) : []);
  let columns = $derived(widths.length);
  let header = $derived(
    first?.header ?? Array.from({ length: columns }, (_, i) => t('preview.table.column', { n: i + 1 })),
  );
  let gutter = $derived(Math.max(48, String(total).length * 8 + 20));
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 10));
  let to = $derived(Math.min(total, Math.ceil((scrollTop + height) / ROW_HEIGHT) + 10));

  // The pages the rows in view need.
  $effect(() => {
    if (!first) return;
    for (let p = Math.floor(from / PAGE_ROWS); p <= Math.floor(Math.max(from, to - 1) / PAGE_ROWS); p++)
      void page(p);
  });

  function rowAt(i: number): string[] | null {
    return pages[Math.floor(i / PAGE_ROWS)]?.[i % PAGE_ROWS] ?? null;
  }
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, k) => from + k));
  let fullWidth = $derived(gutter + widths.reduce((a, b) => a + b, 0));
</script>

<div class="flex h-full min-h-0 flex-col" data-table-viewer>
  {#if failed}
    <p class="p-6 text-[13px] text-muted-foreground" role="status">{failed}</p>
  {:else if !first}
    <p class="p-6 text-[13px] text-faint">{t('layout.viewer.loading')}</p>
  {:else}
    <div
      class="relative min-h-0 flex-1 overflow-auto font-mono text-[12px]"
      bind:clientHeight={height}
      onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)}
      role="grid"
      aria-rowcount={total + 1}
      aria-colcount={columns}
    >
      <div
        class="sticky top-0 z-10 flex border-b border-border bg-code-head"
        style:width="{fullWidth}px"
        role="row"
      >
        <span class="sticky left-0 shrink-0 bg-code-head" style:width="{gutter}px"></span>
        {#each header as name, c (c)}
          <span
            class="truncate border-l border-border px-2 font-sans text-[12px] leading-[26px] font-medium text-foreground"
            style:width="{widths[c] ?? 80}px"
            title={name}
            role="columnheader"
          >
            {name}
          </span>
        {/each}
      </div>
      <div class="relative" style:height="{total * ROW_HEIGHT}px" style:width="{fullWidth}px">
        {#each shown as i (i)}
          {@const row = rowAt(i)}
          <div
            class="absolute left-0 flex border-b border-border/60 hover:bg-hover"
            style:top="{i * ROW_HEIGHT}px"
            style:height="{ROW_HEIGHT}px"
            role="row"
            aria-rowindex={i + 2}
          >
            <span
              class="sticky left-0 shrink-0 bg-background pr-2 text-right leading-[26px] text-faint tabular-nums"
              style:width="{gutter}px"
            >
              {i + 1}
            </span>
            {#if row}
              {#each widths as w, c (c)}
                <span
                  class="truncate border-l border-border/60 px-2 leading-[26px] text-body select-text"
                  style:width="{w}px"
                  title={row[c] && row[c].length > 30 ? row[c] : undefined}
                  role="gridcell"
                >
                  {row[c] ?? ''}
                </span>
              {/each}
            {/if}
          </div>
        {/each}
      </div>
    </div>
  {/if}
  <footer
    class="flex h-7 shrink-0 items-center gap-1.5 border-t border-border px-3 text-[11.5px] text-faint tabular-nums"
  >
    {#if first}
      <span>{t(total === 1 ? 'preview.table.row' : 'preview.table.rows', { count: total })}</span>
      <span>·</span>
      <span>{t('preview.table.columns', { count: columns })}</span>
      {#if truncated}<span>·</span><span class="text-state-attention">{t('preview.table.cut')}</span>{/if}
      <span class="flex-1"></span>
      <span>{t('preview.table.delimiter', { name: delimiterName(first.delimiter) })}</span>
      <span>·</span>
      <span>{first.encoding}</span>
    {/if}
  </footer>
</div>
