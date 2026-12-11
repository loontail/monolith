<script lang="ts">
  // The commits that changed a file, newest first and through its renames, as git lists them for it:
  // its lanes (a commit's line goes to the file's commit before it), its subject and when; 200 at a
  // time. A click, or Enter on the row the arrows went to, picks that commit (its caller opens it in
  // the Git tab, where the names of branches and tags are). Another file's (or the same file's from
  // another commit) keeps the commits that show for a moment (`GRACE_MS`), then a spinner over their
  // place, which they give way to as it fades in (`give-way`), until its first page is read, which then shows from its top. A table as the graph is: a ruled head that names and resizes its columns, and a rule at
  // the right edge of every column but the last down to the list's foot, its own ground.
  import { untrack } from 'svelte';
  import {
    Button,
    ColumnEdges,
    ColumnHeads,
    ColumnWidths,
    ErrorState,
    EmptyState,
    LoadingState,
    Overdue,
    ruledGround,
  } from '@monolith/design-system';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitApi, type GitError, type HistoryRow } from '$lib/git/api';
  import { errorOf } from '$lib/git/errors';
  import { createLayout, type CellRow, type Layout } from '$lib/git/graph/layout';
  import { EDGE, GRAPH_COLUMNS, graphFit, lanesWidth, nodeX, ROW } from '$lib/git/graph/paths';
  import { minute } from '$lib/git/minute.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import FileHistoryRow from './FileHistoryRow.svelte';
  import GraphScroll from './GraphScroll.svelte';

  interface Props {
    repoId: string;
    path: string;
    /** Start at this commit instead of HEAD. */
    rev?: string | null;
    /** A commit of the history was picked. */
    onpick: (row: HistoryRow) => void;
    /** Its first answer is here: commits, or why there are none. */
    onshown?: () => void;
  }

  let { repoId, path, rev = null, onpick, onshown }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();
  /** Of the graph's columns, the lanes, the message and when. */
  const COLUMNS = GRAPH_COLUMNS.filter((c) => ['graph', 'message', 'when'].includes(c.id));
  /**
   * Px the lanes stand in from the Graph column's left edge: with their own 8 to the first mark, the
   * marks and the column's name start 18 px in, on the text line of the head over the table.
   */
  const LEAD = 10;

  let rows = $state.raw<readonly HistoryRow[]>([]);
  let cells = $state.raw<readonly CellRow[]>([]);
  let lanes = $state(1);
  let layout: Layout = createLayout(null);
  let more = $state(false);
  let reading = $state(false);
  let error = $state.raw<GitError | null>(null);
  let turn = 0;
  /** Whose commits show: `key` of the file and commit they were read for. */
  let shownKey = $state('');
  let shownPath = $state('');
  let key = $derived(JSON.stringify([repoId, path, rev]));
  /** Another's commits are read past the moment: the ones that showed gave way to the wait. */
  const switching = new Overdue(() => reading && shownKey !== '' && key !== shownKey);
  let pane = $state<HTMLElement>();
  /** The row the arrows went to. */
  let active = $state(-1);
  /** How far the lanes, their lead with them, are scrolled in their column. */
  let graphX = $state(0);

  async function read(skip: number): Promise<void> {
    const asked = { key, path };
    // More of another file's than the one that shows is not asked for.
    if (skip > 0 && asked.key !== shownKey) return;
    const mine = ++turn;
    reading = true;
    try {
      const r = await gitApi.gitFileHistory(repoId, path, rev, skip);
      if (mine !== turn) return;
      // The next file's first answer takes the place of what showed, from its top.
      if (asked.key !== shownKey) {
        rows = [];
        cells = [];
        more = false;
        active = -1;
        graphX = 0;
        if (pane) pane.scrollTop = 0;
        shownKey = asked.key;
        shownPath = asked.path;
      }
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
      if (mine === turn) reading = false;
    }
  }

  $effect(() => {
    if (shownKey !== '' || error) onshown?.();
  });

  $effect(() => {
    void key;
    // What shows stays until the next is read.
    error = null;
    untrack(() => void read(0));
    return () => void turn++;
  });
  $effect(() => minute.follow());

  // ---- The columns ----

  const columns = new ColumnWidths('git.history', COLUMNS);
  let heads = $derived([
    { id: 'graph', label: t('git.graph.graph'), class: 'pr-2 pl-glyph' },
    { id: 'message', label: t('git.graph.message'), class: 'px-2' },
    { id: 'when', label: t('git.graph.when'), class: 'justify-end px-2' },
  ]);
  /** Where the rules stand: on the last pixel of every column it shows but the last. */
  let rules = $derived.by(() => {
    const shown = COLUMNS.filter((c) => c.fill || columns.width(c.id) > 0);
    let x = 0;
    return shown.slice(0, -1).map((c) => (x += columns.width(c.id)) - 1);
  });
  let outer = $state(0);
  let width = $derived(lanesWidth(lanes));
  // Not before the table is laid out: its share of no room is none.
  $effect(() => {
    if (columns.room > 0) columns.prefer('graph', graphFit(lanes, columns.room) + LEAD);
  });
  let bar = $derived(pane && columns.room > 0 ? Math.max(0, outer - columns.room) : 0);

  // ---- The keys ----

  let list = $state<HTMLElement>();
  const idOf = (i: number) => `${uid}-${i}`;
  /**
   * The lanes scroll sideways so that a row's node is in their column, clear of an edge they go on
   * past; near the first or the last lane the edge is the lanes' own, the first one's with its lead.
   */
  const seeLane = (i: number) => {
    const cell = cells[i];
    if (!cell) return;
    const room = columns.width('graph');
    const at = LEAD + nodeX(cell.lane);
    const most = Math.max(0, LEAD + width - room);
    if (at - EDGE < graphX) graphX = Math.min(most, Math.max(0, at - EDGE));
    else if (at + EDGE > graphX + room) graphX = Math.min(most, Math.max(0, at + EDGE - room));
  };
  const pick = (i: number) => {
    const row = rows[i];
    if (!row) return;
    active = i;
    seeLane(i);
    onpick(row);
  };

  function onkeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.altKey || event.metaKey || rows.length === 0) return;
    const here = Math.max(0, active);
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
  class="flex min-h-0 flex-1 flex-col"
  bind:clientWidth={outer}
  style="{columns.style}; --graph-x: {LEAD - graphX}px"
  data-git-history={shownPath || path}
>
  {#if rows.length > 0}
    <ColumnHeads {columns} {heads} ruled style="padding-right: {bar}px" data-git-history-head />
  {/if}
  <!-- The edges stand over the list's box, not in it: they do not scroll with the rows. -->
  <div class="relative flex min-h-0 flex-1 flex-col">
    <div
      bind:this={pane}
      bind:clientWidth={columns.room}
      class={['min-h-0 flex-1 overflow-y-auto', switching.late && 'give-way']}
      style:--rules={ruledGround(rows.length > 0 ? rules : [])}
      data-ruled-rows
    >
      {#if error && rows.length === 0}
        <div class="px-glyph py-2.5">
          <ErrorState
            scale="row"
            text={t('git.history.failed', { reason: error.message })}
            actions={[{ label: t('git.tryAgain'), onclick: () => void read(0) }]}
          />
        </div>
      {:else if rows.length === 0 && reading}
        <LoadingState scale="page" />
      {:else if rows.length === 0}
        <div class="px-glyph py-2.5"><EmptyState scale="row" text={t('git.history.none')} /></div>
      {:else}
        <div
          bind:this={list}
          role="listbox"
          tabindex="0"
          class="focus-inset"
          aria-label={t('git.history.label', { file: visibleText(shownPath || path) })}
          aria-activedescendant={active >= 0 ? idOf(active) : undefined}
          {onkeydown}
        >
          {#each rows as row, i (row.id)}
            {@const cell = cells[i]}
            {#if cell}
              <FileHistoryRow
                id={idOf(i)}
                repo={repoId}
                {row}
                cells={cell}
                top={i * ROW}
                {lanes}
                active={i === active}
                shift={graphX - LEAD}
                graphWidth={columns.width('graph')}
                onclick={() => pick(i)}
              />
            {/if}
          {/each}
        </div>
        {#if error}
          <!-- The next page could not be read: what is listed stays. -->
          <div class="px-glyph py-1.5">
            <ErrorState
              scale="row"
              text={t('git.history.failed', { reason: error.message })}
              actions={[{ label: t('git.tryAgain'), busy: reading, onclick: () => void read(rows.length) }]}
            />
          </div>
        {:else if more}
          <div class="px-glyph py-1.5">
            <Button variant="ghost" size="sm" busy={reading} onclick={() => void read(rows.length)}>
              {t('git.history.more')}
            </Button>
          </div>
        {/if}
      {/if}
    </div>
    {#if rows.length > 0}<ColumnEdges {columns} {heads} keys={false} />{/if}
    {#if switching.late}
      <!-- Over the commits that showed, seen under it while it fades in. -->
      <LoadingState scale="page" after={0} class="absolute inset-0" data-steady-late />
    {/if}
  </div>
  <GraphScroll left={0} width={columns.width('graph')} lanes={LEAD + width} rows={pane} bind:x={graphX} />
</div>
