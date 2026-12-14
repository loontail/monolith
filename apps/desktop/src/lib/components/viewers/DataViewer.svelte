<script lang="ts">
  // Spreadsheets (XLSX, XLSM, XLSB, XLS, ODS), SQLite databases and Parquet files:
  // parsed in Rust, rows paged 500 at a time. Where there are several sheets or tables, the one on
  // screen is picked in the file's header (TablePicker), so the grid has all of the room. Formulas
  // are not evaluated; a database is read with one fixed query per table and from a copy in memory,
  // so nothing here can change it. Sheets, rows, columns and who wrote it go to the file popover. A
  // new version on disk is read again on the same sheet. Another sheet leaves the one that shows on
  // screen for a moment, then a spinner in its place, until the next one's first rows are read; a
  // new version of the same sheet leaves it until then.
  import { untrack } from 'svelte';
  import { EmptyState, Steady } from '@monolith/design-system';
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
  /** The version `tables` was read from. */
  let version = '';
  let problem = $state<string | null>(null);
  /** The table picked; the one on screen is `sheet`'s until the picked one's first page is read. */
  let current = $state(0);

  /** A table on screen: its first page (columns, length, notes), its pages so far, its length. */
  interface Sheet {
    /** The version and the table it was read for. */
    key: string;
    index: number;
    first: DataPage;
    pages: Readonly<Record<number, (string | null)[][]>>;
    total: number;
  }
  let sheet = $state.raw<Sheet | null>(null);
  /** The sheet asked for, while its first page is on its way. */
  let asking = $state<string | null>(null);
  /** The sheet asked for last could not be read. */
  let failed = $state(false);
  /** Which pages of the sheet on screen were asked for: bookkeeping, not state. */
  let asked: { key: string; pages: Set<number> } = { key: '', pages: new Set() };
  let run = 0;

  $effect(() => {
    const { id } = root;
    const { path } = target;
    const tag = stat.version.tag;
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
        version = tag;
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

  /**
   * Another table, or the same of a new version: the one on screen stays (another table's for a
   * moment, then its wait) until the picked one's first page is read, and then gives way to it whole.
   */
  async function select(index: number): Promise<void> {
    current = index;
    previewTabs.set(tab, 'table', index);
    const mine = ++run;
    if (!tables || tables.tables.length === 0) {
      asking = null;
      return;
    }
    const key = `${version}\u0000${index}`;
    asking = key;
    try {
      const r = await workspace.previewTablePage(root.id, target.path, index, 0, PAGE);
      if (mine !== run) return;
      asking = null;
      if (r.status !== 'ok') {
        failed = true;
        return;
      }
      const first = r.data as DataPage;
      failed = false;
      asked = { key, pages: new Set([0]) };
      sheet = { key, index, first, pages: { 0: first.rows }, total: Number(first.totalRows) };
    } catch {
      if (mine !== run) return;
      asking = null;
      failed = true;
    }
  }

  /** A page of the sheet on screen. */
  async function page(n: number): Promise<void> {
    const on = sheet;
    if (!on || asked.key !== on.key || asked.pages.has(n)) return;
    asked.pages.add(n);
    const mark = asked;
    try {
      const r = await workspace.previewTablePage(root.id, target.path, on.index, n * PAGE, PAGE);
      const now = sheet;
      if (now?.key !== on.key || r.status !== 'ok') return;
      const data = r.data as DataPage;
      // A view's length shows as far as it was read.
      sheet = {
        ...now,
        pages: { ...now.pages, [n]: data.rows },
        total: Math.max(now.total, Number(data.totalRows)),
      };
    } catch {
      mark.pages.delete(n);
    }
  }

  function want(from: number, to: number): void {
    for (let p = Math.floor(from / PAGE); p <= Math.floor(Math.max(from, to - 1) / PAGE); p++) void page(p);
  }

  let first = $derived(sheet?.first ?? null);
  let total = $derived(sheet?.total ?? 0);
  const row = (i: number) => sheet?.pages[Math.floor(i / PAGE)]?.[i % PAGE] ?? null;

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
  let table = $derived(sheet ? (tables?.tables[sheet.index] ?? null) : null);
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
      onpick={(index) => void select(index)}
    />
  {/if}
{/snippet}

{#if problem}
  <PreviewProblem {...props} code={problem} />
{:else}
  <div class="flex h-full min-h-0 flex-col" data-data-viewer={sheet || failed ? 'ok' : 'loading'}>
    <div class="relative flex min-h-0 flex-1 flex-col">
      {#if failed}
        <CannotShow {root} path={target.path} {stat} text={t('preview.data.pageFailed')} failed />
      {:else if tables && tables.tables.length === 0}
        <EmptyState scale="page" text={t('preview.data.none')} />
      {:else}
        <!-- Nothing read yet, the tables or the first sheet: its wait shows. -->
        <Steady
          of={{ value: sheet ?? undefined, pending: asking !== null || tables === null }}
          hides={sheet === null || current !== sheet.index}
        >
          {#snippet children(on)}
            {#if on.total === 0 && columns.length === 0}
              <EmptyState scale="page" text={t('preview.data.empty')} />
            {:else}
              {#key on.key}
                <DataGrid
                  {columns}
                  {widths}
                  total={on.total}
                  {row}
                  {want}
                  table={JSON.stringify([root.id, target.path, table?.name ?? on.index])}
                />
              {/key}
            {/if}
          {/snippet}
        </Steady>
      {/if}
    </div>
    <ViewerNote {notes} />
  </div>
{/if}
