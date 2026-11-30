<script lang="ts">
  // The history of a checkout: the uncommitted changes when there are some, then every commit the
  // names reach, with its lanes, and each stash at the commit it was made on. Rows are drawn as they
  // are seen; older commits are read on the way down, and new ones leave the view where it is. The
  // head's lines resize the columns; lanes wider than their column scroll in it, the table does not.
  // Branches in Solo, or hidden, leave every row where it is: the others, or they, go faint, and a
  // strip over the table says which and ends it.
  import { tick, untrack } from 'svelte';
  import {
    ColumnHeads,
    ColumnWidths,
    ContextMenu,
    ErrorState,
    IconButton,
    LoadingState,
    SearchField,
    Spinner,
  } from '$lib/components/ui';
  import { X } from '$lib/components/ui/icons';
  import type { StashRef, Tip } from '$lib/git/api';
  import type { CellRow } from '$lib/git/graph/layout';
  import { GRAPH_COLUMNS, graphFit, laneInView, lanesOf, lanesWidth, ROW } from '$lib/git/graph/paths';
  import { AHEAD } from '$lib/git/graph/store.svelte';
  import { minute } from '$lib/git/minute.svelte';
  import { openRef } from '$lib/git/open';
  import { extend, pickedOf, toggle } from '$lib/git/picks';
  import { keyOfTip, rowOfTip, stashKey, tipsByCommit } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { dimmedOf, tipsOf } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import CommitMenu from './CommitMenu.svelte';
  import CommitsMenu from './CommitsMenu.svelte';
  import GraphFocus from './GraphFocus.svelte';
  import GraphRow from './GraphRow.svelte';
  import GraphScroll from './GraphScroll.svelte';
  import RefMenu from './RefMenu.svelte';
  import TipMenu from './TipMenu.svelte';
  import WorkMenu from './WorkMenu.svelte';

  let { projectId, repo, visible }: { projectId: string; repo: RepoState; visible: boolean } = $props();
  const t = i18n.t;
  const uid = $props.id();
  const OVER = 8;

  let graph = $derived(repo.graph);
  let root = $state<HTMLElement>();
  let box = $state<HTMLElement>();
  let scrollTop = $state(0);
  let height = $state(0);

  $effect(() => {
    if (visible) return minute.follow();
  });

  // ---- The columns ----

  const columns = new ColumnWidths('git.graph', GRAPH_COLUMNS);
  let lanes = $derived(lanesWidth(graph.lanes));

  /** How far the lanes are scrolled in their column. */
  let graphX = $state(0);

  // ---- The rows ----

  let dirty = $derived(
    repo.groups.conflicts.length + repo.groups.changes.length + repo.groups.staged.length > 0,
  );
  // Their line is drawn to HEAD; without them a stash on HEAD stands in its lane.
  $effect(() => {
    graph.changes = dirty;
  });
  /** The row of the uncommitted changes comes first, when there are some. */
  let lead = $derived(dirty ? 1 : 0);
  // The store's rows grow in place as they stream: they are read through it, which tells who reads them.
  let total = $derived(graph.commits.length + lead);
  let from = $derived(Math.max(0, Math.floor(scrollTop / ROW) - OVER));
  let to = $derived(Math.min(total, Math.ceil((scrollTop + height) / ROW) + OVER));
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i));
  let tips = $derived(tipsByCommit(repo.refs?.tips ?? []));
  let remotes = $derived(repo.refs?.remotes.map((r) => r.name) ?? []);
  let first = $derived<CellRow>({
    lane: 0,
    hue: 0,
    pieces:
      graph.head !== null && graph.commits.length > 0
        ? [{ kind: 'out', from: 0, to: 0, hue: 0, dashed: true, work: true }]
        : [],
  });
  let failure = $derived(
    graph.state === 'failed' ? graph.error : graph.commits.length === 0 ? repo.refsError : null,
  );
  /** The commit, or the stash, of a row. */
  const commitAt = (row: number) => (row < lead ? undefined : graph.commits[row - lead]);

  // ---- Solo and Hide ----

  let dimmed = $derived(
    dimmedOf(
      repo.focus,
      { commits: graph.commits, cells: graph.cells, indexOf: (id) => graph.indexOf(id) },
      repo.refs?.tips ?? [],
      repo.refs?.locals ?? [],
      graph.head,
    ),
  );
  /** The row of the uncommitted changes: its line is faint with it. */
  let workFaint = $derived(dimmed?.work ? new Set(first.pieces) : undefined);
  /** The colour of a branch's line in Solo: that of its tip's row, where it was read. */
  function hueOf(name: string): number | null {
    const [oid] = tipsOf([name], repo.refs?.tips ?? [], repo.refs?.locals ?? []).get(name) ?? [];
    const index = oid === undefined ? -1 : graph.indexOf(oid);
    return index < 0 ? null : (graph.cells[index]?.hue ?? null);
  }
  /** The previous or the next commit the branches in Solo reach, from the selected row. */
  function step(by: 1 | -1) {
    if (!dimmed) return;
    for (let row = (onRow ? at : lead - 1) + by; row >= lead && row < total; row += by) {
      const commit = commitAt(row);
      if (commit && !commit.stash && !dimmed.rows.has(commit.id)) {
        go(row);
        return;
      }
    }
  }
  let at = $derived.by(() => {
    const { selection } = repo;
    if (selection.kind === 'work') return 0;
    const id = selection.kind === 'stash' ? selection.oid : selection.id;
    const index = graph.indexOf(id);
    return index < 0 ? -1 : index + lead;
  });
  let onRow = $derived(at >= 0 && (repo.selection.kind !== 'work' || lead > 0));
  /** Several commits that are selected; the keys are at one of them (`at`). */
  let several = $derived(new Set(repo.selection.kind === 'commits' ? repo.selection.ids : []));
  const idOf = (row: number) => `${uid}-${row}`;
  const cellAt = (row: number) => (row < lead ? first : graph.cells[row - lead]);

  // Until it is dragged, the Graph column is as wide as the lanes of the rows on screen.
  let seen = $derived(lanesOf(shown.flatMap((row) => cellAt(row) ?? [])));
  $effect(() => columns.prefer('graph', graphFit(seen, columns.room)));

  $effect(() => {
    graph.lastShown = Math.max(0, to - 1 - lead);
    if (to >= total - AHEAD && graph.more && graph.state === 'ready') void graph.loadMore();
  });

  // ---- New commits leave the view where it is ----

  let anchor: { id: string; offset: number } | null = null;
  function onscroll() {
    if (!box) return;
    scrollTop = box.scrollTop;
    const row = Math.floor(scrollTop / ROW);
    const commit = commitAt(row);
    anchor = commit && scrollTop >= 1 ? { id: commit.id, offset: scrollTop - row * ROW } : null;
  }
  $effect(() => {
    void graph.version;
    void lead;
    if (!box || !anchor) return;
    const index = graph.indexOf(anchor.id);
    if (index < 0) return;
    const place = (index + lead) * ROW + anchor.offset;
    if (Math.abs(place - box.scrollTop) >= 1) box.scrollTop = place;
  });

  // Another checkout: from the top.
  $effect(() => {
    void repo.id;
    untrack(() => {
      anchor = null;
      if (box) box.scrollTop = 0;
      graphX = 0;
    });
  });

  // ---- The card of what runs, over the rows' corner ----

  /** Between the last row and the card, px. */
  const CLEAR = 8;
  /**
   * While the card of what runs or ran stands over the rows' corner (OpStatus, beside the graph in
   * the tab), the rows end this much lower, so that the last of them can be scrolled above it; the
   * keys bring a row to above it too.
   */
  let foot = $state(0);
  $effect(() => {
    // Its words and bar change as it runs; its size is watched for that.
    void repo.card?.kind;
    const rows = box;
    if (!rows || typeof ResizeObserver === 'undefined') return;
    let card: HTMLElement | null = null;
    const measure = () => {
      const edge = card?.getBoundingClientRect();
      foot =
        edge && edge.height > 0 ? Math.max(0, rows.getBoundingClientRect().bottom - edge.top + CLEAR) : 0;
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(rows);
    // The card comes in after what it says.
    void tick().then(() => {
      card = root?.parentElement?.querySelector<HTMLElement>(':scope > [data-git-card]') ?? null;
      if (card) sizes.observe(card);
      measure();
    });
    return () => {
      sizes.disconnect();
      foot = 0;
    };
  });

  /** A row comes into view, above the card where there is one, and its node into the Graph column. */
  function see(row: number, middle = false) {
    if (!box) return;
    seeLane(row);
    const top = row * ROW;
    const room = Math.max(ROW, box.clientHeight - foot);
    if (top >= box.scrollTop && top + ROW <= box.scrollTop + room) return;
    if (middle) box.scrollTop = Math.max(0, top - room / 2 + ROW / 2);
    else box.scrollTop = top < box.scrollTop ? top : top + ROW - room;
  }

  /** The lanes scroll sideways so that a row's node is in their column. */
  function seeLane(row: number) {
    const cell = cellAt(row);
    if (cell) graphX = laneInView(cell.lane, graphX, columns.width('graph'));
  }

  // A name of the refs, or a commit from elsewhere: the graph goes there.
  $effect(() => {
    const asked = repo.reveal;
    if (!asked || !visible) return;
    untrack(() => void reveal(asked.id));
  });
  async function reveal(id: string) {
    const row = await graph.ensure(id);
    await tick();
    if (row >= 0) see(row + lead, true);
    if (repo.reveal?.id === id) repo.reveal = null;
  }

  // A stash picked among the names, not here: the graph goes to its row once its commit was read,
  // once for each pick, not again each time the tab is seen.
  /** The stash picked last, here or among the names. */
  let picked: string | null = null;
  $effect(() => {
    const { selection } = repo;
    if (selection.kind !== 'stash') picked = null;
    else if (visible && picked !== selection.oid) {
      picked = selection.oid;
      untrack(() => void revealStash(selection.oid));
    }
  });
  async function revealStash(oid: string) {
    const base = repo.refs?.stashes.find((s) => s.oid === oid)?.base;
    // The graph starts from each stash's commit; one it does not (yet) is not looked for through the
    // whole history.
    if (!base || !graph.startsFrom(base)) return;
    await graph.ensure(base);
    await tick();
    const index = graph.indexOf(oid);
    const still = repo.selection.kind === 'stash' && repo.selection.oid === oid;
    if (index >= 0 && still) see(index + lead, true);
  }

  /** The graph's commits from one to the other, both in, without stashes. */
  function between(a: string, b: string): string[] {
    const [i, j] = [graph.indexOf(a), graph.indexOf(b)];
    if (i < 0 || j < 0) return [b];
    return graph.commits
      .slice(Math.min(i, j), Math.max(i, j) + 1)
      .filter((c) => !c.stash)
      .map((c) => c.id);
  }

  /** Ctrl+click takes a commit in or out of several, Shift+click the commits from where they began. */
  function select(row: number, event?: MouseEvent) {
    seeLane(row);
    const commit = commitAt(row);
    const toggles = event !== undefined && (event.ctrlKey || event.metaKey);
    if (commit && !commit.stash && (toggles || event?.shiftKey)) {
      const order = (id: string) => graph.indexOf(id);
      repo.select(
        toggles ? toggle(repo.selection, commit.id, order) : extend(repo.selection, commit.id, between),
      );
      return;
    }
    if (commit?.stash) {
      picked = commit.stash.oid;
      repo.select({ kind: 'stash', oid: commit.stash.oid }, stashKey(commit.stash.oid));
    } else repo.select(commit ? { kind: 'commit', id: commit.id } : { kind: 'work' });
  }

  function pill(tip: Tip) {
    const key = keyOfTip(tip);
    if (key === null) return;
    repo.ref = key;
    const rows = document.querySelectorAll<HTMLElement>('[data-ref-row]');
    [...rows]
      .find((el) => el.dataset.refRow === key && !el.closest('[inert]'))
      ?.scrollIntoView({ block: 'nearest' });
  }

  /** A pill's double click: a branch is checked out, a worktree's branch goes to its worktree. */
  function open(tip: Tip) {
    const row = rowOfTip(tip, repo.refs);
    if (row) openRef(projectId, repo, row);
  }

  function go(row: number) {
    if (total === 0) return;
    const next = Math.max(0, Math.min(total - 1, row));
    select(next);
    see(next);
  }

  /** Shift+arrow: the commits from where the selection began to the next one that way. */
  function widen(step: 1 | -1) {
    let next = (onRow ? at : lead - 1) + step;
    while (next >= lead && next < total && commitAt(next)?.stash) next += step;
    const commit = next >= lead ? commitAt(next) : undefined;
    if (!commit || commit.stash) return;
    repo.select(extend(repo.selection, commit.id, between));
    see(next);
  }

  function onkeydown(event: KeyboardEvent) {
    const page = Math.max(1, Math.floor(height / ROW) - 1);
    const here = onRow ? at : -1;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.shiftKey && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      widen(event.key === 'ArrowDown' ? 1 : -1);
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') go(here + 1);
    else if (event.key === 'ArrowUp') go(Math.max(0, here - 1));
    else if (event.key === 'PageDown') go(here + page);
    else if (event.key === 'PageUp') go(here - page);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(total - 1);
    else if (event.key === 'Enter') focusColumn();
    else return;
    event.preventDefault();
  }

  /** Shift+click and Ctrl+click select rows, not the words on them; the keys stay with the list. */
  function onmousedown(event: MouseEvent) {
    if (event.button !== 0 || !(event.shiftKey || event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    box?.focus({ preventScroll: true });
  }

  function focusColumn() {
    const column = box?.closest('[data-git-tab]')?.querySelector<HTMLElement>('[data-git-column]');
    column?.querySelector<HTMLElement>('button:not(:disabled), textarea, [tabindex="0"]')?.focus();
  }

  // ---- Finding a commit ----

  let finding = $state(false);
  let wanted = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let searching = $state(false);
  let nothing = $state(false);
  let hits = $derived(finding ? graph.find(wanted) : []);
  let tinted = $derived(new Set(hits));

  /** Ctrl+F. */
  export function find() {
    finding = true;
    void tick().then(() => {
      field?.focus();
      field?.select();
    });
  }

  function close() {
    finding = false;
    wanted = '';
    box?.focus({ preventScroll: true });
  }

  function show(index: number) {
    if (!graph.commits[index]) return;
    select(index + lead);
    see(index + lead, true);
  }

  async function next(step: 1 | -1) {
    if (hits.length > 0) {
      const here = onRow ? at - lead : -1;
      const found =
        step === 1
          ? (hits.find((i) => i > here) ?? hits[0])
          : (hits.findLast((i) => i < here) ?? hits.at(-1));
      if (found !== undefined) show(found);
      return;
    }
    if (wanted.trim() === '' || searching) return;
    searching = true;
    const asked = wanted;
    const id = await graph.findFurther(asked);
    const row = id === null ? -1 : await graph.ensure(id);
    searching = false;
    if (asked !== wanted) return;
    nothing = row < 0;
    if (row >= 0) show(row);
  }

  function onfindkey(event: KeyboardEvent) {
    if (event.key === 'Enter') void next(event.shiftKey ? -1 : 1);
    else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    } else return;
    event.preventDefault();
  }

  $effect(() => {
    void wanted;
    nothing = false;
  });

  // ---- The menus ----

  let menu = $state.raw<
    | { id: string }
    | { ids: readonly string[] }
    | { stash: StashRef }
    | { tip: Tip; at: string }
    | 'work'
    | null
  >(null);
  function oncontextmenucapture(event: MouseEvent) {
    const on = event.target instanceof Element ? event.target : null;
    const key =
      on?.closest<HTMLElement>('[data-git-row]')?.dataset.gitRow ??
      // The menu key asks for the row that is selected.
      (on === box ? (onRow ? (commitAt(at)?.id ?? 'work') : undefined) : undefined);
    const { changes, staged } = repo.groups;
    if (key === undefined || (key === 'work' && changes.length + staged.length === 0)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // A pill: the menu of its name.
    const full = on?.closest<HTMLElement>('[data-git-ref]')?.dataset.gitRef;
    const tip = full === undefined ? undefined : tips.get(key)?.find((t) => t.full === full);
    const named = tip && rowOfTip(tip, repo.refs) ? { tip, at: key } : null;
    // One of several that are selected: the menu is of all of them (a pill's of its name), and they
    // stay selected.
    if (several.has(key)) {
      menu = named ?? { ids: pickedOf(repo.selection) };
      return;
    }
    const stash = key === 'work' ? undefined : graph.commits[graph.indexOf(key)]?.stash;
    menu = key === 'work' ? 'work' : stash ? { stash } : (named ?? { id: key });
    select(key === 'work' ? 0 : graph.indexOf(key) + lead);
  }
</script>

<div
  bind:this={root}
  class="flex min-h-0 min-w-0 flex-1 flex-col"
  style="{columns.style}; --graph-x: {-graphX}px"
  data-git-graph
  data-git-commits={graph.commits.length}
>
  {#if dimmed}
    <GraphFocus {repo} names={dimmed.names} {hueOf} onstep={step} />
  {/if}
  {#if finding}
    <div class="flex h-8 shrink-0 items-center gap-2 border-b border-line px-1.5" data-git-find>
      <SearchField
        bind:ref={field}
        bind:value={wanted}
        placeholder={t('git.graph.find')}
        busy={searching}
        class="flex-1"
        onkeydown={onfindkey}
      />
      {#if nothing}<span class="shrink-0 text-label text-faint" role="status">
          {t('git.graph.findNone')}
        </span>{/if}
      <IconButton label={t('git.graph.findClose')} icon={X} size="sm" onclick={close} />
    </div>
  {:else}
    <ColumnHeads
      {columns}
      heads={[
        { id: 'refs', label: t('git.graph.refs'), class: 'justify-end pr-2 pl-1.5' },
        { id: 'graph', label: t('git.graph.graph'), class: 'gap-2 pl-2' },
        { id: 'message', label: t('git.graph.message'), class: 'px-2' },
        { id: 'when', label: t('git.graph.when'), class: 'px-2' },
      ]}
      data-measure="git-graph-head"
    >
      {#snippet cell(id)}
        {#if id === 'graph' && graph.busy && graph.state === 'ready'}<Spinner />{/if}
      {/snippet}
    </ColumnHeads>
  {/if}
  <ContextMenu.Root>
    <ContextMenu.Trigger>
      {#snippet child({ props })}
        <!-- Until the first commits are read the list is as high as its rows, and what it says of
             them stands under it: a list box holds options only. -->
        <div
          {...props}
          bind:this={box}
          bind:clientHeight={height}
          bind:clientWidth={columns.room}
          class={['min-h-0 overflow-y-auto focus-inset', graph.commits.length > 0 ? 'flex-1' : 'shrink-0']}
          role="listbox"
          tabindex="0"
          aria-label={t('git.graph.list')}
          aria-multiselectable="true"
          aria-activedescendant={onRow && at >= from && at < to ? idOf(at) : undefined}
          {onscroll}
          {onkeydown}
          {onmousedown}
          {oncontextmenucapture}
          data-git-rows
          data-git-several={several.size || undefined}
        >
          <div class="relative" style:height="{total * ROW + foot}px">
            <div class="absolute inset-x-0" style:top="{from * ROW}px">
              {#each shown as row (row < lead ? 'work' : (commitAt(row)?.id ?? row))}
                {@const commit = commitAt(row) ?? null}
                {@const cell = row < lead ? first : graph.cells[row - lead]}
                {#if cell && (row < lead || commit)}
                  <GraphRow
                    id={idOf(row)}
                    repo={repo.id}
                    {commit}
                    cells={cell}
                    top={row * ROW}
                    lanes={graph.lanes}
                    tips={commit && !commit.stash ? tips.get(commit.id) : undefined}
                    {remotes}
                    selected={(onRow && row === at) || (commit !== null && several.has(commit.id))}
                    hit={row >= lead && tinted.has(row - lead)}
                    faint={dimmed !== null && (commit ? dimmed.rows.has(commit.id) : dimmed.work)}
                    faintPieces={row < lead ? workFaint : dimmed?.pieces}
                    {dirty}
                    onclick={(event) => select(row, event)}
                    onpill={pill}
                    onopen={open}
                    worktrees={repo.refs?.worktrees}
                    locals={repo.refs?.locals}
                    refsWidth={columns.width('refs')}
                  />
                {/if}
              {/each}
            </div>
          </div>
        </div>
      {/snippet}
    </ContextMenu.Trigger>
    <ContextMenu.Content label={t('git.graph.list')}>
      {#if menu === 'work'}
        <WorkMenu {repo} />
      {:else if menu && 'stash' in menu}
        <RefMenu
          {projectId}
          {repo}
          row={{ kind: 'stash', key: stashKey(menu.stash.oid), label: menu.stash.message, stash: menu.stash }}
        />
      {:else if menu && 'tip' in menu}
        <TipMenu {projectId} {repo} tip={menu.tip} at={menu.at} />
      {:else if menu && 'ids' in menu}
        <CommitsMenu {repo} ids={menu.ids} />
      {:else if menu}
        <CommitMenu {projectId} {repo} id={menu.id} />
      {/if}
    </ContextMenu.Content>
  </ContextMenu.Root>
  <GraphScroll
    left={columns.width('refs')}
    width={columns.width('graph')}
    {lanes}
    rows={box}
    bind:x={graphX}
  />
  {#if failure}
    <div class="shrink-0 px-3.5 py-2" data-git-graph-state="failed">
      <ErrorState
        scale="row"
        text={t('git.graph.failed', { reason: failure.message })}
        actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
      />
    </div>
  {:else if graph.commits.length === 0 && repo.head?.kind === 'unborn'}
    <p class="shrink-0 px-3.5 py-2 text-row text-faint" data-git-graph-state="none">{t('git.graph.none')}</p>
  {:else if graph.commits.length === 0}
    <div class="shrink-0 px-3.5 py-2" data-git-graph-state="loading">
      <LoadingState scale="row" text={t('git.graph.loading')} />
    </div>
  {/if}
</div>
