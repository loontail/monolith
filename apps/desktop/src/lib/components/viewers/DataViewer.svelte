<script lang="ts">
  // Spreadsheets (XLSX, XLSM, XLSB, XLS, ODS), SQLite databases and Parquet files:
  // parsed in Rust, rows paged 500 at a time. Where there are several sheets or tables, the one on
  // screen is picked in the file's header (TablePicker), so the grid has all of the room. Formulas
  // are not evaluated; a database is read with one fixed query per table and from a copy in memory,
  // so nothing here can change it. Sheets, rows, columns and who wrote it go to the file popover. A
  // new version on disk is read again on the same sheet.
  import { untrack } from 'svelte';
  import { EmptyState, LoadingState } from '$lib/components/ui';
  import type { DataColumn, DataPage, DataTables } from '$lib/ipc/bindings';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { targetId } from '$lib/layout/strip';
  import { workspace } from '$lib/workspace';
  import { mergeNotes, noteKey } from '$lib/workspace/previewData';
  import { previewTabs } from '$lib/workspace/previewTabs';
  import { columnWidths } from '$lib/workspace/table';
  import DataGrid from './DataGrid.svelte';
  import CannotShow from './CannotShow.svelte';
  import PreviewProblem from './PreviewProblem.svelte';
  import TablePicker from './TablePicker.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let props: ViewerProps = $props();
  let { root, target, stat, onfacts, onheader } = $derived(props);
  const t = i18n.t;
  const PAGE = 500;

  let tab = $derived(targetId('file', target));
  let tables = $state.raw<DataTables | null>(null);
  let problem = $state<string | null>(null);
  let current = $state(0);
  /** The table on screen: its first page (columns, length, notes) and its pages so far. */
  let first = $state.raw<DataPage | null>(null);
  let failed = $state(false);
  let pages = $state.raw<Record<number, (string | null)[][]>>({});
  let total = $state(0);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  let asked = new Set<number>();
  let run = 0;

  $effect(() => {
    const { id } = root;
    const { path } = target;
    void stat.version.tag;
    let alive = true;
    void workspace
      .previewTables(id, path)
      .then((r) => {
        if (!alive) return;
        if (r.status !== 'ok') {
          problem = r.error.code ?? 'other';
          return;
        }
        problem = null;
        const read = r.data as DataTables;
        tables = read;
        // The table the tab was on, else the first sheet that is not hidden.
        const kept = untrack(() => previewTabs.get<number>(tab, 'table'));
        const at = read.tables.findIndex((x) => !x.hidden);
        untrack(() => select(kept !== undefined && kept < read.tables.length ? kept : Math.max(0, at)));
      })
      .catch(() => {
        if (alive) problem = 'other';
      });
    untrack(() =>
      previewTabs.onClose(tab, 'data', () => void workspace.previewRelease(id, path).catch(() => {})),
    );
    return () => {
      alive = false;
      run += 1;
    };
  });

  function select(index: number): void {
    current = index;
    previewTabs.set(tab, 'table', index);
    run += 1;
    first = null;
    failed = false;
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
        if (n === 0) failed = true;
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
  let several = $derived((tables?.tables.length ?? 0) > 1);
  let notes = $derived(
    mergeNotes(tables?.notes ?? [], first?.notes ?? []).map((n) => ({
      id: n.code,
      text: t(noteKey(n), { count: n.count }),
    })),
  );

  $effect(() => {
    if (!tables) return onfacts?.([]);
    onfacts?.([
      ...(tables.tables.length > 1
        ? [
            {
              key: (typed ? 'viewer.fact.tables' : 'viewer.fact.sheets') as MessageKey,
              value: String(tables.tables.length),
            },
          ]
        : []),
      ...(first
        ? [
            { key: 'viewer.fact.rows' as const, value: total.toLocaleString() },
            { key: 'viewer.fact.columns' as const, value: String(columns.length) },
          ]
        : []),
      ...(tables.createdBy ? [{ key: 'viewer.fact.writtenBy' as const, value: tables.createdBy }] : []),
    ]);
  });

  // The picker stands in the header while there is more than one to pick from.
  $effect(() => {
    if (!several) return;
    onheader?.(picker);
    return () => onheader?.(null);
  });
</script>

{#snippet picker()}
  {#if tables}
    <TablePicker
      tables={tables.tables}
      {current}
      label={t(typed ? 'viewer.bar.tables' : 'viewer.bar.sheets')}
      onpick={select}
    />
  {/if}
{/snippet}

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-data-viewer={first || failed ? 'ok' : 'loading'}>
    <div class="relative flex min-h-0 flex-1 flex-col">
      {#if failed}
        <CannotShow {root} path={target.path} {stat} text={t('preview.data.pageFailed')} failed />
      {:else if tables && tables.tables.length === 0}
        <EmptyState scale="page" text={t('preview.data.none')} />
      {:else if !first}
        <LoadingState scale="page" text={t('preview.data.loading')} />
      {:else if total === 0 && columns.length === 0}
        <EmptyState scale="page" text={t('preview.data.empty')} />
      {:else}
        {#key current}
          <DataGrid
            {columns}
            {widths}
            {total}
            {row}
            {want}
            table={JSON.stringify([root.id, target.path, table?.name ?? current])}
          />
        {/key}
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}
