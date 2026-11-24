<script lang="ts">
  // Spreadsheets (XLSX, XLSM, XLSB, XLS, ODS), SQLite databases and Parquet files (W5-05;
  // ide-program §2.3): parsed in Rust, one tab per sheet or table, rows paged 500 at a time.
  // Formulas are not evaluated; a database is read with one fixed query per table and from a
  // copy in memory, so nothing here can change it.
  import { onDestroy, onMount } from 'svelte';
  import { formatBytes } from '$lib/chat/composer';
  import type { DataColumn, DataPage, DataTables } from '$lib/ipc/bindings';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { targetId } from '$lib/layout/tabs';
  import { workspace } from '$lib/workspace';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import { columnWidths } from '$lib/workspace/table';
  import DataGrid from './DataGrid.svelte';
  import PreviewNotes from './PreviewNotes.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import type { ViewerProps } from './types';

  let props: ViewerProps = $props();
  let { root, target, stat } = $derived(props);
  const t = i18n.t;
  const PAGE = 500;

  let tab = $derived(targetId('preview', target));
  let tables = $state.raw<DataTables | null>(null);
  let problem = $state<string | null>(null);
  let current = $state(0);
  /** The table on screen: its first page (columns, length, notes) and its pages so far. */
  let first = $state.raw<DataPage | null>(null);
  let failed = $state<string | null>(null);
  let pages = $state.raw<Record<number, (string | null)[][]>>({});
  let total = $state(0);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  let asked = new Set<number>();
  let run = 0;

  async function open(): Promise<void> {
    try {
      const r = await workspace.previewTables(root.id, target.path);
      if (r.status !== 'ok') {
        problem = r.error.code ?? 'other';
        return;
      }
      tables = r.data as DataTables;
      // The table the tab was on, else the first sheet that is not hidden.
      const kept = previewTabs.get<number>(tab, 'table');
      const at = tables.tables.findIndex((x) => !x.hidden);
      select(kept !== undefined && kept < tables.tables.length ? kept : Math.max(0, at));
    } catch {
      problem = 'other';
    }
  }
  onMount(() => {
    const { id } = root;
    const { path } = target;
    previewTabs.onClose(tab, 'data', () => void workspace.previewRelease(id, path).catch(() => {}));
    void open();
  });

  function select(index: number): void {
    current = index;
    previewTabs.set(tab, 'table', index);
    run += 1;
    first = null;
    failed = null;
    pages = {};
    total = 0;
    asked = new Set();
    if (tables && tables.tables.length > 0) void page(0);
  }

  async function page(n: number): Promise<void> {
    if (asked.has(n)) return;
    asked.add(n);
    const mine = run;
    try {
      const r = await workspace.previewTablePage(root.id, target.path, current, n * PAGE, PAGE);
      if (mine !== run) return;
      if (r.status !== 'ok') {
        if (n === 0) failed = r.error.code ?? 'other';
        return;
      }
      const data = r.data as DataPage;
      if (n === 0) first = data;
      pages = { ...pages, [n]: data.rows };
      // A view's length shows as far as it was read.
      total = Math.max(total, Number(data.totalRows));
    } catch {
      asked.delete(n);
    }
  }

  function want(from: number, to: number): void {
    for (let p = Math.floor(from / PAGE); p <= Math.floor(Math.max(from, to - 1) / PAGE); p++) void page(p);
  }

  const row = (i: number) => pages[Math.floor(i / PAGE)]?.[i % PAGE] ?? null;

  /** A database's and a Parquet file's columns carry their types; a sheet's are letters. */
  let typed = $derived(tables?.format === 'sqlite' || tables?.format === 'parquet');
  let columns = $derived(
    (first?.columns ?? []).map((c: DataColumn) => ({
      name: c.name,
      numeric: c.numeric,
      hint: typed ? c.typeName : undefined,
    })),
  );
  let widths = $derived(
    first
      ? columnWidths(
          first.columns.map((c: DataColumn) => (typed ? `${c.name} ${c.typeName}` : c.name)),
          first.rows.map((r) => r.map((cell) => cell ?? '')),
        )
      : [],
  );
  let table = $derived(tables?.tables[current] ?? null);
  let notes = $derived([...(tables?.notes ?? []), ...(first?.notes ?? [])]);

  onDestroy(() => {
    run += 1;
  });
</script>

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-data-viewer={first || failed ? 'ok' : 'loading'}>
    {#if tables && tables.tables.length > 1}
      <div
        class="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-2 py-1"
        role="tablist"
      >
        {#each tables.tables as item, i (i)}
          <button
            type="button"
            role="tab"
            aria-selected={i === current}
            class={cn(
              'flex h-6 shrink-0 items-center gap-1.5 rounded-md px-2 text-[12px] hover:bg-hover',
              i === current ? 'bg-hover text-foreground' : 'text-muted-foreground',
            )}
            onclick={() => select(i)}
          >
            <span class="max-w-52 truncate">{item.name}</span>
            {#if item.hidden}<span class="text-[11px] text-faint">{t('preview.data.hidden')}</span>{/if}
            {#if item.kind === 'view'}<span class="text-[11px] text-faint">
                {t('preview.data.view')}
              </span>{/if}
            {#if item.rows !== null && item.rows !== undefined}
              <span class="text-[11px] text-faint tabular-nums">{Number(item.rows).toLocaleString()}</span>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
    {#if failed}
      <p class="flex-1 p-6 text-[13px] text-muted-foreground" role="status">{t('preview.data.pageFailed')}</p>
    {:else if tables && tables.tables.length === 0}
      <p class="flex-1 p-6 text-[13px] text-muted-foreground" role="status">{t('preview.data.none')}</p>
    {:else if !first}
      <p class="flex-1 p-6 text-[13px] text-faint">{t('preview.data.loading')}</p>
    {:else if total === 0 && columns.length === 0}
      <p class="flex-1 p-6 text-[13px] text-muted-foreground" role="status">{t('preview.data.empty')}</p>
    {:else}
      {#key `${current}`}
        <DataGrid {columns} {widths} {total} {row} {want} />
      {/key}
    {/if}
    <footer
      class="flex h-7 shrink-0 items-center gap-1.5 overflow-hidden border-t border-border px-3 text-[11.5px] whitespace-nowrap text-faint tabular-nums"
    >
      {#if first}
        <span>
          {t(total === 1 ? 'preview.table.row' : 'preview.table.rows', { count: total.toLocaleString() })}
        </span>
        <span aria-hidden="true">·</span>
        <span>{t('preview.table.columns', { count: columns.length })}</span>
        <PreviewNotes {notes} />
      {/if}
      <span class="flex-1"></span>
      {#if tables?.createdBy}
        <span class="truncate">{t('preview.data.writtenBy', { name: tables.createdBy })}</span>
        <span aria-hidden="true">·</span>
      {/if}
      <span>{formatBytes(stat.size)}</span>
      {#if tables}
        <span aria-hidden="true">·</span>
        <span class="uppercase">{table && tables.format}</span>
      {/if}
    </footer>
  </div>
{/if}
