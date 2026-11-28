<script lang="ts">
  // The commits that changed a file, newest first and through its renames, as a graph: the names at
  // each, its lanes (a commit's line goes to the file's commit before it), its subject and when; 200
  // at a time. A click, or Enter on the row the arrows went to, shows what that commit changed in the
  // file; the list stays (hidden) meanwhile, so that it comes back with its pages and where it was
  // scrolled.
  import { tick } from 'svelte';
  import {
    Button,
    ColumnHeads,
    ColumnWidths,
    ErrorState,
    EmptyState,
    LoadingState,
  } from '$lib/components/ui';
  import { visibleText } from '$lib/cards/visibleText';
  import { git } from '$lib/git';
  import { gitApi, type GitError, type HistoryRow } from '$lib/git/api';
  import { errorOf } from '$lib/git/errors';
  import { createLayout, type CellRow, type Layout } from '$lib/git/graph/layout';
  import { GRAPH_COLUMNS, graphFit, laneInView, lanesWidth } from '$lib/git/graph/paths';
  import type { GraphCommit } from '$lib/git/graph/store.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { tipsByCommit } from '$lib/git/refs';
  import { i18n } from '$lib/i18n/index.svelte';
  import GraphRow from './GraphRow.svelte';
  import GraphScroll from './GraphScroll.svelte';

  interface Props {
    repoId: string;
    path: string;
    /** Start at this commit instead of HEAD. */
    rev?: string | null;
    /** The row whose diff showed last. */
    selected?: string | null;
    /** A commit's diff shows in its place. */
    hidden?: boolean;
    /** A commit's diff of the file; `from` where that commit renamed it. */
    onpick: (row: HistoryRow, from: string | null) => void;
  }

  let { repoId, path, rev = null, selected = null, hidden = false, onpick }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();
  const LATE_MS = 150;

  let rows = $state.raw<readonly HistoryRow[]>([]);
  let cells = $state.raw<readonly CellRow[]>([]);
  let lanes = $state(1);
  let layout: Layout = createLayout(null);
  let more = $state(false);
  let reading = $state(false);
  let late = $state(false);
  let error = $state.raw<GitError | null>(null);
  let turn = 0;
  let pane = $state<HTMLElement>();
  /** How far the list was scrolled while it showed. */
  let scrolled = 0;
  /** The row the arrows went to. */
  let active = $state(-1);
  /** How far the lanes are scrolled in their column. */
  let graphX = $state(0);

  async function read(skip: number): Promise<void> {
    const mine = ++turn;
    reading = true;
    const timer = setTimeout(() => {
      if (mine === turn) late = true;
    }, LATE_MS);
    try {
      const r = await gitApi.gitFileHistory(repoId, path, rev, skip);
      if (mine !== turn) return;
      if (r.status === 'ok') {
        if (skip === 0) layout = createLayout(null);
        const laid = layout.push(r.data.rows);
        rows = skip === 0 ? r.data.rows : [...rows, ...r.data.rows];
        cells = skip === 0 ? laid : [...cells, ...laid];
        lanes = layout.lanes;
        more = r.data.more;
        error = null;
      } else if (r.error.code !== 'cancelled') error = r.error;
    } catch (e) {
      if (mine === turn) error = errorOf(e);
    } finally {
      clearTimeout(timer);
      if (mine === turn) {
        reading = false;
        late = false;
      }
    }
  }

  $effect(() => {
    void [repoId, path, rev];
    rows = [];
    cells = [];
    more = false;
    error = null;
    scrolled = 0;
    active = -1;
    graphX = 0;
    void read(0);
    return () => void turn++;
  });
  $effect(() => {
    if (!hidden) return minute.follow();
  });

  // A hidden list is not laid out, and forgets how far it was scrolled.
  $effect(() => {
    if (hidden || !pane) return;
    const at = pane;
    void tick().then(() => (at.scrollTop = scrolled));
  });

  // ---- The columns ----

  const columns = new ColumnWidths('git.history', GRAPH_COLUMNS);
  let outer = $state(0);
  let width = $derived(lanesWidth(lanes));
  $effect(() => columns.prefer('graph', graphFit(lanes, columns.room)));
  let bar = $derived(pane && columns.room > 0 ? Math.max(0, outer - columns.room) : 0);

  /** The repository's names: the pills at the commits. */
  let refs = $derived(git.repo(repoId)?.refs ?? null);
  let tips = $derived(tipsByCommit(refs?.tips ?? []));
  let remotes = $derived(refs?.remotes.map((r) => r.name) ?? []);
  const commitOf = (row: HistoryRow): GraphCommit => ({
    id: row.id,
    parents: row.parents,
    author: row.author,
    at: row.at,
    subject: row.subject,
  });

  // ---- The keys ----

  let list = $state<HTMLElement>();
  const idOf = (i: number) => `${uid}-${i}`;
  /** The lanes scroll sideways so that a row's node is in their column. */
  const seeLane = (i: number) => {
    const cell = cells[i];
    if (cell) graphX = laneInView(cell.lane, graphX, columns.width('graph'));
  };
  const pick = (i: number) => {
    const row = rows[i];
    if (!row) return;
    active = i;
    seeLane(i);
    onpick(row, row.from ?? null);
  };

  function onkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey || rows.length === 0) return;
    const here =
      active >= 0
        ? active
        : Math.max(
            0,
            rows.findIndex((r) => r.id === selected),
          );
    const to =
      event.key === 'ArrowDown'
        ? here + (active >= 0 ? 1 : 0)
        : event.key === 'ArrowUp'
          ? here - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : null;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(here);
      return;
    }
    if (to === null) return;
    event.preventDefault();
    active = Math.max(0, Math.min(rows.length - 1, to));
    seeLane(active);
    list?.querySelector(`#${CSS.escape(idOf(active))}`)?.scrollIntoView({ block: 'nearest' });
  }
</script>

<div
  class={['flex min-h-0 flex-1 flex-col', hidden && 'hidden']}
  bind:clientWidth={outer}
  style="{columns.style}; --graph-x: {-graphX}px"
  data-git-history={path}
>
  {#if rows.length > 0}
    <ColumnHeads
      {columns}
      heads={[
        { id: 'refs', label: t('git.graph.refs'), class: 'justify-end pr-2 pl-1.5' },
        { id: 'graph', label: t('git.graph.graph'), class: 'pl-2' },
        { id: 'message', label: t('git.graph.message'), class: 'px-2' },
        { id: 'when', label: t('git.graph.when'), class: 'px-2' },
      ]}
      style="padding-right: {bar}px"
    />
  {/if}
  <div
    bind:this={pane}
    bind:clientWidth={columns.room}
    class="min-h-0 flex-1 overflow-y-auto"
    onscroll={(e) => {
      if (!hidden) scrolled = e.currentTarget.scrollTop;
    }}
  >
    {#if error && rows.length === 0}
      <div class="px-[18px] py-2.5">
        <ErrorState
          scale="row"
          text={t('git.history.failed', { reason: error.message })}
          actions={[{ label: t('git.tryAgain'), onclick: () => void read(0) }]}
        />
      </div>
    {:else if rows.length === 0 && reading}
      {#if late}<div class="px-[18px] py-2.5">
          <LoadingState scale="row" text={t('git.history.reading')} />
        </div>{/if}
    {:else if rows.length === 0}
      <div class="px-[18px] py-2.5"><EmptyState scale="row" text={t('git.history.none')} /></div>
    {:else}
      <div
        bind:this={list}
        role="listbox"
        tabindex="0"
        class="focus-inset"
        aria-label={t('git.history.label', { file: visibleText(path) })}
        aria-activedescendant={active >= 0 ? idOf(active) : undefined}
        {onkeydown}
      >
        {#each rows as row, i (row.id)}
          {@const cell = cells[i]}
          {#if cell}
            <GraphRow
              id={idOf(i)}
              repo={repoId}
              commit={commitOf(row)}
              cells={cell}
              {lanes}
              tips={tips.get(row.id)}
              {remotes}
              selected={row.id === selected}
              hit={i === active}
              onclick={() => pick(i)}
              data-git-history-row={row.id}
            />
          {/if}
        {/each}
      </div>
      {#if error}
        <!-- The next page could not be read: what is listed stays. -->
        <div class="px-[18px] py-1.5">
          <ErrorState
            scale="row"
            text={t('git.history.failed', { reason: error.message })}
            actions={[{ label: t('git.tryAgain'), busy: reading, onclick: () => void read(rows.length) }]}
          />
        </div>
      {:else if more}
        <div class="px-[18px] py-1.5">
          <Button variant="ghost" size="sm" busy={reading} onclick={() => void read(rows.length)}>
            {t('git.history.more')}
          </Button>
        </div>
      {/if}
    {/if}
  </div>
  <GraphScroll
    left={columns.width('refs')}
    width={columns.width('graph')}
    lanes={width}
    rows={pane}
    bind:x={graphX}
  />
</div>
