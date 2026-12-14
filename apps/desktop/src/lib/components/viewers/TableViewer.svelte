<script lang="ts">
  // CSV and TSV as a grid: the core sniffs the delimiter and the
  // header and pages the rows (`fs_table_page`, 1000 rows a read); only the rows in view are in the
  // page, so a file of millions of rows scrolls like a small one. Cells are text. Rows, columns,
  // delimiter and encoding go to the file popover; cells cut at the core's caps are a note. A new
  // version on disk is read again at the same scroll.
  import { untrack } from 'svelte';
  import { LoadingState } from '@monolith/design-system';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { TablePage } from '$lib/ipc/bindings';
  import { workspace } from '$lib/workspace';
  import { columnWidths, PAGE_ROWS } from '$lib/workspace/table';
  import CannotShow from './CannotShow.svelte';
  import DataGrid from './DataGrid.svelte';
  import type { ViewerProps } from './types';
  import ViewerNote from './ViewerNote.svelte';

  let { root, target, stat, onfacts }: ViewerProps = $props();
  const t = i18n.t;

  const DELIMITERS: Readonly<Record<string, MessageKey>> = {
    '\t': 'viewer.delimiter.tab',
    ',': 'viewer.delimiter.comma',
    ';': 'viewer.delimiter.semicolon',
    '|': 'viewer.delimiter.pipe',
  };

  let first = $state.raw<TablePage | null>(null);
  let failed = $state(false);
  /** Pages by number (0-based, PAGE_ROWS rows each). */
  let pages = $state.raw<Record<number, string[][]>>({});
  let truncated = $state(false);
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- which pages were asked for, not state
  let asked = new Set<number>();
  /** Answers of an older version say nothing. */
  let version = '';
  /** The rows on screen. */
  let range: [number, number] = [0, 0];

  async function page(n: number): Promise<void> {
    if (asked.has(n)) return;
    asked.add(n);
    const mine = version;
    try {
      const r = await workspace.fsTablePage(root.id, target.path, n * PAGE_ROWS, PAGE_ROWS);
      if (mine !== version) return;
      if (r.status !== 'ok') {
        if (n === 0) failed = true;
        return;
      }
      if (n === 0) first = r.data as TablePage;
      if (r.data.truncated) truncated = true;
      pages = { ...pages, [n]: r.data.rows };
    } catch {
      asked.delete(n);
    }
  }

  // The first page and the rows on screen, again for each version; what is shown stays until the
  // new rows come.
  $effect(() => {
    version = stat.version.tag;
    untrack(() => {
      asked = new Set();
      failed = false;
      truncated = false;
      void page(0);
      want(...range);
    });
  });

  let total = $derived(first ? Number(first.totalRows) : 0);
  let widths = $derived(first ? columnWidths(first.header ?? null, first.rows) : []);
  let columns = $derived(
    (
      first?.header ??
      Array.from({ length: widths.length }, (_, i) => t('preview.table.column', { n: i + 1 }))
    ).map((name) => ({ name })),
  );

  $effect(() => {
    if (!first) return onfacts?.([]);
    const delimiter = DELIMITERS[first.delimiter];
    onfacts?.([
      { key: 'viewer.fact.rows', value: total.toLocaleString() },
      { key: 'viewer.fact.columns', value: String(widths.length) },
      { key: 'viewer.fact.delimiter', value: delimiter ? t(delimiter) : first.delimiter },
      { key: 'viewer.fact.encoding', value: first.encoding },
    ]);
  });

  function want(from: number, to: number): void {
    range = [from, to];
    for (let p = Math.floor(from / PAGE_ROWS); p <= Math.floor(Math.max(from, to - 1) / PAGE_ROWS); p++)
      void page(p);
  }

  const row = (i: number) => pages[Math.floor(i / PAGE_ROWS)]?.[i % PAGE_ROWS] ?? null;
</script>

<div class="flex h-full min-h-0 flex-col" data-table-viewer>
  {#if failed && !first}
    <CannotShow {root} path={target.path} {stat} text={t('layout.viewer.failed')} failed />
  {:else if !first}
    <LoadingState scale="page" />
  {:else}
    <DataGrid {columns} {widths} {total} {row} {want} table={JSON.stringify([root.id, target.path])} />
    <ViewerNote notes={truncated ? [{ id: 'cut', text: t('preview.table.cut') }] : []} />
  {/if}
</div>
