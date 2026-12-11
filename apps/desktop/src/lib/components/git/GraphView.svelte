<script lang="ts" module>
  import type { RepoState } from '$lib/git/repo.svelte';

  /** Where the rows of a checkout were: the commit at the top, how far into it, the lanes' scroll. */
  interface Place {
    readonly id: string;
    readonly offset: number;
    readonly x: number;
  }
  /** Each checkout's place, kept while a file stands in the graph's place. */
  const places = new WeakMap<RepoState, Place>();
</script>

<script lang="ts">
  // The history of a checkout: the uncommitted changes when there are some, then every commit the
  // names reach, with its lanes, and each stash at the commit it was made on. Rows are drawn as they
  // are seen; older commits are read on the way down, and new ones leave the view where it is. A
  // table: its ruled head names the columns (Branch or tag, Graph, Message, Author, When; who only
  // where the message keeps its room beside it) and its edges resize them, with
  // the keys too; a rule at the right edge of every column but the last runs on from the head's foot
  // to the island's, under the rows, but not through a chosen row: its band, a plate one sees the
  // pane through, reads whole. The same edges over the rows are the pointer's (`ColumnEdges`). Lanes
  // wider than their column scroll in it, the table does not, and a row's node cut out of it stands
  // pinned at its edge. The head's lines close the list at its top, scrolled or not.
  // Find leaves every row where it is: its window is a popup over the rows' top right corner and the
  // list keeps no room for it, so it changes nothing of the table. A row the keys or Find bring into
  // view comes to the first whole row under the window (the first rows, which cannot scroll higher,
  // stay under it), the rows scrolled by whole rows so that their edges stand on the heads' line. The rows it keeps (its conditions, the branches in Solo or not hidden, its window
  // says which; a stash, whose subject is not what its words find, only where it has none)
  // look as ever, the found words of a message marked, and the rest lose their colour (`tonesOf`:
  // their lines grey, a line between kept commits whole). A branch picked in Solo brings its tip into
  // view; any other change of Find, where no kept row is in view, goes to the first one; F3 and the
  // arrows of Find go from one to the next, each selected and brought into view. Under Find's Only
  // matches only the kept commits and the uncommitted changes stand, each run of the rest one row
  // that says how many and shows them again, grey, on a click.
  // Back from a file that stood in its place, the rows are where they were, and so are they in
  // another worktree of the same repository; another checkout starts at its top. A name picked in
  // the refs, a commit from elsewhere and a branch checked out come into view the least way, a few
  // px in from the edge; one in view moves nothing. A click on a row, or Enter, shows what is selected in the right column, opened if it
  // was closed (Enter takes the focus there); the keys only select. The rows drive the column: a
  // pointer on them leaves a floating one open, and Esc in the column comes back to them.
  import { tick, untrack } from 'svelte';
  import {
    Button,
    ColumnEdges,
    ColumnHeads,
    ColumnWidths,
    ContextMenu,
    ErrorState,
    LoadingState,
    ruledGround,
    Spinner,
  } from '$lib/components/ui';
  import type { StashRef, Tip } from '$lib/git/api';
  import { marksOf } from '$lib/git/find';
  import { hiddenView } from '$lib/git/graph/hidden';
  import type { CellRow } from '$lib/git/graph/layout';
  import {
    GRAPH_COLUMNS,
    graphFit,
    laneInView,
    lanesOf,
    lanesWidth,
    refsFit,
    ROW,
  } from '$lib/git/graph/paths';
  import { AHEAD } from '$lib/git/graph/store.svelte';
  import { tonesOf } from '$lib/git/graph/tones';
  import { minute } from '$lib/git/minute.svelte';
  import { openRef } from '$lib/git/open';
  import { paneOf, selectionKey } from '$lib/git/pane';
  import { extend, pickedOf, toggle } from '$lib/git/picks';
  import { keyOfTip, rowOfTip, stashKey, tipsByCommit } from '$lib/git/refs';
  import { keptOf, leftOutOf, type Focus } from '$lib/git/solo';
  import { i18n } from '$lib/i18n/index.svelte';
  import { layout } from '$lib/stores';
  import CommitMenu from './CommitMenu.svelte';
  import CommitsMenu from './CommitsMenu.svelte';
  import FindWindow from './find/FindWindow.svelte';
  import GraphGap from './GraphGap.svelte';
  import GraphRow from './GraphRow.svelte';
  import GraphScroll from './GraphScroll.svelte';
  import RefMenu from './RefMenu.svelte';
  import TipMenu from './TipMenu.svelte';
  import WorkMenu from './WorkMenu.svelte';

  let {
    projectId,
    repo,
    visible,
  }: {
    projectId: string;
    repo: RepoState;
    visible: boolean;
  } = $props();
  const t = i18n.t;
  const uid = $props.id();
  const OVER = 8;
  /** A row brought into view the least way stands this far in from the edge it came in at, px. */
  const NEAR = 8;
  /** The rows whose lanes the Graph column fits until it is dragged: a tall window's. */
  const FIT_ROWS = 40;

  let graph = $derived(repo.graph);
  let root = $state<HTMLElement>();
  let box = $state<HTMLElement>();
  let scrollTop = $state(0);
  let height = $state(0);

  $effect(() => {
    if (visible) return minute.follow();
  });

  // ---- What Solo, Hide and Find keep of the rows ----

  let rows = $derived({
    commits: graph.commits,
    indexOf: (id: string) => graph.indexOf(id),
  });
  /** What Solo or Hide leaves out: Find's Branch chip says which branches. */
  let focused = $derived(
    leftOutOf(repo.focus, rows, repo.refs?.tips ?? [], repo.refs?.locals ?? [], graph.head),
  );
  let find = $derived(repo.find);
  let dirty = $derived(
    repo.groups.conflicts.length + repo.groups.changes.length + repo.groups.staged.length > 0,
  );
  // Their line is drawn to HEAD; without them a stash on HEAD stands in its lane.
  $effect(() => {
    graph.changes = dirty;
  });
  /** The commits Find keeps; null: no filter of it. */
  let lit = $derived(find.lit);
  /** Under Only matches: only the kept commits, and the runs of the rest shown again; a row for each other run. */
  let hidden = $derived.by(() => {
    if (!find.hide || !lit) return null;
    const off = focused?.rows;
    const { opened } = find;
    return hiddenView(
      graph.commits,
      (i) => {
        const c = graph.commits[i];
        if (c === undefined) return false;
        return opened.has(c.id) || (!c.stash && lit.has(c.id) && !(off?.has(c.id) ?? false));
      },
      graph.head,
      dirty,
    );
  });
  /** The commits read and not shown after the last kept one, and those not read yet. */
  let older = $derived.by(() => {
    if (!hidden) return 0;
    const read = graph.commits.reduce((n, c) => (c.stash ? n : n + 1), 0);
    return hidden.after + Math.max(0, find.total - read);
  });

  // ---- The columns ----

  const columns = new ColumnWidths('git.table', GRAPH_COLUMNS);
  /** The columns' names, as the head shows them: each over its cells' words. */
  let heads = $derived([
    { id: 'refs', label: t('git.graph.refs'), class: 'justify-end px-2' },
    { id: 'graph', label: t('git.graph.graph'), class: 'gap-1.5 px-2' },
    { id: 'message', label: t('git.graph.message'), class: 'px-2' },
    { id: 'author', label: t('git.graph.author'), class: 'px-2' },
    { id: 'when', label: t('git.graph.when'), class: 'justify-end px-2' },
  ]);
  /**
   * Where the rules stand, px from the table's left: on the last pixel of every column it shows but
   * the last, whose edge is the island's.
   */
  let rules = $derived.by(() => {
    const shown = GRAPH_COLUMNS.filter((c) => c.fill || columns.width(c.id) > 0);
    let x = 0;
    return shown.slice(0, -1).map((c) => (x += columns.width(c.id)) - 1);
  });
  /** Lanes of the widest row: of the kept commits' own layout under Hide. */
  let laneCount = $derived(hidden ? hidden.lanes : graph.lanes);
  let lanes = $derived(lanesWidth(laneCount));

  /** How far the lanes are scrolled in their column. */
  let graphX = $state(0);

  // ---- The rows ----

  /** The row of the uncommitted changes comes first, when there are some. */
  let lead = $derived(dirty ? 1 : 0);
  // The store's rows grow in place as they stream: they are read through it, which tells who reads them.
  let total = $derived((hidden ? hidden.rows.length : graph.commits.length) + lead);
  /** While the rows are read again from the top, the list keeps the height it had. */
  let keptHeight = $derived(hidden ? 0 : graph.kept + lead);
  // The rows in the box: under Find's window too (`over`, the room above the rows while it stands).
  let from = $derived.by(() => Math.max(0, Math.floor(scrollTop / ROW) - OVER));
  let to = $derived.by(() => Math.min(total, Math.ceil((scrollTop + height) / ROW) + OVER));
  let shown = $derived(Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i));
  let tips = $derived(tipsByCommit(repo.refs?.tips ?? []));
  let remotes = $derived(repo.refs?.remotes.map((r) => r.name) ?? []);
  /** The row of the uncommitted changes: their line to HEAD, where HEAD is shown. */
  let first = $derived<CellRow>({
    lane: 0,
    hue: 0,
    pieces:
      graph.head !== null && graph.commits.length > 0 && (!hidden || hidden.work)
        ? [{ kind: 'out', from: 0, to: 0, hue: 0, dashed: true, work: true }]
        : [],
  });
  let failure = $derived(
    graph.state === 'failed' ? graph.error : graph.commits.length === 0 ? repo.refsError : null,
  );
  /** The commit, or the stash, of a row; none for a run of hidden ones. */
  function commitAt(row: number) {
    if (row < lead) return undefined;
    if (!hidden) return graph.commits[row - lead];
    const shown = hidden.rows[row - lead];
    return shown?.kind === 'commit' ? graph.commits[shown.index] : undefined;
  }
  /** The row of a commit that was read (and is shown); -1. */
  function rowOf(id: string): number {
    if (hidden) {
      const r = hidden.index.get(id);
      return r === undefined ? -1 : r + lead;
    }
    const index = graph.indexOf(id);
    return index < 0 ? -1 : index + lead;
  }
  /** The row is chosen: the keys' row where a row is chosen, or one of several commits selected. */
  function pickedAt(row: number): boolean {
    if (row < 0 || row >= total || gapAt(row) !== null) return false;
    const commit = commitAt(row);
    return (onRow && row === at) || (commit !== undefined && several.has(commit.id));
  }
  /**
   * Where the table's rules stand down the list, px from its top: from the top to its foot, but in
   * the runs of chosen rows. `to` null: on to the foot.
   */
  let ruled = $derived.by(() => {
    const chosen = [...several].map(rowOf);
    if (onRow) chosen.push(at);
    const rows = [...new Set(chosen)].filter((row) => pickedAt(row)).sort((a, b) => a - b);
    const spans: { from: number; to: number | null }[] = [];
    let from = 0;
    for (const [i, row] of rows.entries()) {
      // A row under the last one goes on with its run.
      if (i > 0 && rows[i - 1] === row - 1) {
        from = (row + 1) * ROW;
        continue;
      }
      const top = row * ROW;
      if (top > from) spans.push({ from, to: top });
      from = top + ROW;
    }
    spans.push({ from, to: null });
    return spans;
  });
  /** Which of its sides a chosen row shares with a chosen row next to it: one band runs over them. */
  function joinAt(row: number): 'top' | 'bottom' | 'top bottom' | undefined {
    if (!pickedAt(row)) return undefined;
    const sides = [pickedAt(row - 1) && 'top', pickedAt(row + 1) && 'bottom'].filter(Boolean);
    return sides.length > 0 ? (sides.join(' ') as 'top' | 'bottom' | 'top bottom') : undefined;
  }
  /** The commits a row stands for when it is a run of hidden ones; null. */
  function gapAt(row: number): number | null {
    const shown = hidden && row >= lead ? hidden.rows[row - lead] : undefined;
    return shown?.kind === 'gap' ? shown.count : null;
  }
  /** A run of hidden commits shows again, grey: Find does not keep them. */
  function showGap(row: number) {
    const shown = hidden && row >= lead ? hidden.rows[row - lead] : undefined;
    if (shown?.kind === 'gap') find.showRun(graph.commits.slice(shown.from, shown.to).map((c) => c.id));
  }

  // ---- Solo, Hide and Find ----

  /** The rows Find keeps: what its conditions keep of what Solo or Hide does; null: no filter. */
  let kept = $derived(keptOf(lit, focused, rows));
  /**
   * Find keeps the row (every row while nothing filters); a run of hidden commits it does not. A
   * stash, never counted nor stepped to, not while Find has words: what they find in it is git's
   * subject of it, not the words it shows.
   */
  function keptAt(row: number): boolean {
    if (!kept) return true;
    if (row < lead) return kept.work;
    const commit = commitAt(row);
    if (commit?.stash && lit && find.conditions.text.trim() !== '') return false;
    return commit !== undefined && kept.has(commit);
  }
  /**
   * How each row's lines are drawn while Find keeps some rows and not others; under a focus alone
   * what a kept commit reaches is kept, read or not.
   */
  let tones = $derived(kept ? tonesOf(total, cellAt, keptAt, lit === null) : null);
  /**
   * The previous or the next commit Find keeps, from the selected row (or from `start`); past what
   * was read, read on.
   */
  async function stepFind(by: 1 | -1, start = onRow ? at : lead - 1) {
    if (!lit) return;
    for (let row = start + by; row >= lead && row < total; row += by) {
      const commit = commitAt(row);
      if (commit && !commit.stash && kept?.has(commit)) {
        go(row, true);
        return;
      }
    }
    if (by < 0) return;
    // Older than every row that was read: the first of them git kept.
    const next = find.order.find((id) => graph.indexOf(id) < 0);
    if (next === undefined) return;
    const row = await graph.ensure(next);
    await tick();
    const target = row >= 0 ? rowOf(next) : -1;
    if (target >= 0) go(target, true);
  }
  $effect(() => {
    const own = (by: 1 | -1) => void (lit ? stepFind(by) : step(by));
    find.stepper = own;
    return () => {
      if (find.stepper === own) find.stepper = null;
    };
  });
  // A new search, once the tab shows, goes to the first commit it keeps where none it keeps is in
  // view; else the view stays, and the selected commit too where the search keeps it, or the first
  // kept one in view is selected. In view is in the list's box, under Find's window too: the one it
  // stays on or selects there comes out from under the window. Not again when the tab is seen
  // again, nor when the same search is read again.
  let searched = untrack(() => ({ of: find, n: find.searched }));
  $effect(() => {
    const n = find.searched;
    if (searched.of !== find) searched = { of: find, n };
    if (n === searched.n || !visible || !lit) return;
    searched = { of: find, n };
    untrack(() => {
      const shown = inView(true);
      const here = keptInView(true);
      if (here === null) return void stepFind(1, lead - 1);
      const stays = onRow && repo.selection.kind === 'commit' && keptAt(at);
      if (!stays) select(here);
      const row = stays ? at : here;
      if (row >= shown.first && row <= shown.last) see(row, false, 0, true);
    });
  });
  // A branch put in Solo brings its tip into view; any other change of the branches, where no row
  // Find keeps is in view, goes to the first one.
  let branches = untrack(() => ({ of: find, focus: repo.focus }));
  $effect(() => {
    const now = repo.focus;
    const was = branches.of === find ? branches.focus : now;
    branches = { of: find, focus: now };
    if (now === was || !visible) return;
    const added =
      now?.mode === 'solo'
        ? now.names.find((n) => was?.mode !== 'solo' || !was.names.includes(n))
        : undefined;
    untrack(() => void (added && now ? toTip(added, now) : toKept(now)));
  });
  /**
   * The rows wholly in view, under Find's window and above the card; `whole`: in the list's box,
   * the ones under the window too.
   */
  function inView(whole = false): { first: number; last: number } {
    // Find's window covers the list's top: the rows under it are in the box, not in view.
    const top = (box?.scrollTop ?? 0) + (whole ? 0 : cover);
    const room = Math.max(ROW, (box?.clientHeight ?? 0) - under - (whole ? 0 : cover));
    return { first: Math.ceil(top / ROW), last: Math.floor((top + room) / ROW) - 1 };
  }
  /** The first commit Find keeps that is in view (`whole`: as `inView`); null: none is. */
  function keptInView(whole = false): number | null {
    const { first, last } = inView(whole);
    for (let row = Math.max(lead, first); row <= Math.min(last, total - 1); row++) {
      const commit = commitAt(row);
      if (commit && !commit.stash && keptAt(row)) return row;
    }
    return null;
  }
  /**
   * To a branch's tip, read on until it is there; not once the branches are others again. A tip
   * Only matches hides: where no row Find keeps is in view, to the first one.
   */
  async function toTip(name: string, of: Focus) {
    const oid = (repo.refs?.tips ?? []).find((t) => keyOfTip(t) === name)?.oid;
    if (!oid) return;
    const index = await graph.ensure(oid);
    await tick();
    if (repo.focus !== of) return;
    const row = index >= 0 ? rowOf(oid) : -1;
    if (row >= 0) go(row, true, ROW);
    else void toKept(of);
  }
  /** Where no row Find keeps is in view: to the first one (of the branches in Solo, their newest tip). */
  async function toKept(of: Focus | null) {
    if (!kept || keptInView() !== null) return;
    if (lit) return void stepFind(1, lead - 1);
    if (of?.mode === 'solo') {
      const tips = (repo.refs?.tips ?? []).filter((t) => of.names.includes(keyOfTip(t) ?? ''));
      for (const tip of tips) await graph.ensure(tip.oid);
      await tick();
      const newest = Math.min(...tips.map((t) => rowOf(t.oid)).filter((r) => r >= 0));
      if (Number.isFinite(newest) && repo.focus === of) go(newest, true, ROW);
      return;
    }
    for (let row = lead; row < total; row++) {
      const commit = commitAt(row);
      if (commit && !commit.stash && keptAt(row)) return void go(row, true, ROW);
    }
  }
  /** The places of the found words in a row's subject. */
  const marksAt = (subject: string) => marksOf(subject, find.conditions);
  /** The previous or the next commit the branches in Solo reach, from the selected row. */
  function step(by: 1 | -1) {
    if (!focused) return;
    for (let row = (onRow ? at : lead - 1) + by; row >= lead && row < total; row += by) {
      const commit = commitAt(row);
      if (commit && !commit.stash && !focused.rows.has(commit.id)) {
        go(row, true);
        return;
      }
    }
  }
  let at = $derived.by(() => {
    const { selection } = repo;
    if (selection.kind === 'work') return 0;
    return rowOf(selection.kind === 'stash' ? selection.oid : selection.id);
  });
  let onRow = $derived(at >= 0 && (repo.selection.kind !== 'work' || lead > 0));
  /** Several commits that are selected; the keys are at one of them (`at`). */
  let several = $derived(new Set(repo.selection.kind === 'commits' ? repo.selection.ids : []));
  const idOf = (row: number) => `${uid}-${row}`;
  function cellAt(row: number): CellRow | undefined {
    return row < lead ? first : hidden ? hidden.cells[row - lead] : graph.cells[row - lead];
  }

  // Until it is dragged, the Graph column is as wide as the lanes of the first rows shown (as many as
  // a tall window shows), up to its share of the table (`graphFit`). It fits them again once the
  // first commits came, for another checkout, and as Find's Only matches, Hide and Solo change which
  // rows stand; with the table's width, its share; and wider once those rows have more lanes (a merge
  // or a checkout added one), never narrower while one works. Never as the rows scroll: the message
  // does not move while one reads down the history. Lanes wider than it scroll sideways in it.
  let fitted = $state.raw<{ of: readonly unknown[]; lanes: number } | null>(null);
  /** The lanes of the first rows shown, which no scroll and no more rows read change. */
  let firstLanes = $derived(
    lanesOf(
      Array.from({ length: Math.min(total, FIT_ROWS) }, (_, row) => cellAt(row)).filter(
        (cell) => cell !== undefined,
      ),
    ),
  );
  $effect(() => {
    // What the rows shown are of: the checkout, and what Only matches keeps of it (Find's answer,
    // the branches in Solo or hidden, the runs shown again), none of which more rows read change.
    const of = [repo.id, ...(hidden ? [lit, repo.focus, find.opened] : [])];
    if (graph.commits.length === 0) return;
    const lanes = firstLanes;
    const known = untrack(() => fitted);
    const same = known !== null && known.of.length === of.length && known.of.every((v, i) => v === of[i]);
    if (same && lanes <= known.lanes) return;
    fitted = { of, lanes };
  });
  // Not before the table is laid out: its share of no room is none.
  $effect(() => {
    if (fitted && columns.room > 0) columns.prefer('graph', graphFit(fitted.lanes, columns.room));
  });

  // So the Branch or tag column, to the widest names of the same rows (`refsFit`), measured once the
  // names are read and the rows drawn and seen, and again as fonts come in; on the same turns, never
  // as the rows scroll nor as names come and go, so the table does not move while one works in it.
  let named = $state.raw<{ of: object; fonts: number; widest: number } | null>(null);
  let fontsIn = $state(0);
  $effect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    const loaded = () => fontsIn++;
    fonts?.addEventListener?.('loadingdone', loaded);
    return () => fonts?.removeEventListener?.('loadingdone', loaded);
  });
  $effect(() => {
    const [of, fonts] = [fitted, fontsIn];
    if (!of || !repo.refs || !visible || columns.room === 0) return;
    if (named?.of === of && named.fonts === fonts) return;
    void [from, to, tips];
    const frame = requestAnimationFrame(() => {
      const widest = widestNames();
      if (widest !== null) named = { of, fonts, widest };
    });
    return () => cancelAnimationFrame(frame);
  });
  $effect(() => {
    if (named && columns.room > 0) columns.prefer('refs', refsFit(named.widest, columns.room));
  });
  /**
   * The widest names of the first rows shown, whole (a row's pill as wide as its name needs, and the
   * count of its other names), px; null while none of those rows is drawn.
   */
  function widestNames(): number | null {
    let widest: number | null = null;
    for (let row = 0; row < Math.min(total, FIT_ROWS); row++) {
      const drawn = document.getElementById(idOf(row));
      if (!drawn) continue;
      widest ??= 0;
      const names = drawn.querySelector<HTMLElement>('[data-git-names]');
      if (!names) continue;
      const name = names.querySelector<HTMLElement>('[data-cut-text]');
      const unseen = name ? Math.max(0, name.scrollWidth - name.clientWidth) : 0;
      widest = Math.max(widest, names.getBoundingClientRect().width + unseen);
    }
    return widest;
  }

  $effect(() => {
    // Under Hide, the commit of the last row on screen; read on while git keeps commits not read yet.
    const last = hidden
      ? hidden.rows.slice(0, Math.max(0, to - lead)).findLast((r) => r.kind === 'commit')
      : null;
    graph.lastShown = hidden ? (last?.kind === 'commit' ? last.index : 0) : Math.max(0, to - 1 - lead);
    const wanted = !hidden || find.order.length > hidden.kept;
    if (to >= total - AHEAD && wanted && graph.more && graph.state === 'ready') void graph.loadMore();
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
    const row = rowOf(anchor.id);
    if (row < 0) return;
    const place = row * ROW + anchor.offset;
    if (Math.abs(place - box.scrollTop) >= 1) box.scrollTop = place;
  });

  // A file takes the graph's place: where the rows are is kept for when it gives the place back.
  $effect(() => {
    const at = repo;
    return () => {
      if (at === repo && at.centre)
        places.set(at, { id: anchor?.id ?? '', offset: anchor?.offset ?? 0, x: graphX });
    };
  });

  /** The checkout the rows showed last. */
  let before: RepoState | null = null;
  // Back from a file: where it was. Another worktree of the same repository (a double click on its
  // branch goes there), whose rows are the same commits: where they were, and its HEAD comes into
  // view the least way. Another checkout, or the first time: from the top. Either way its rows are
  // drawn there in the frame it shows in.
  $effect.pre(() => {
    void repo.id;
    untrack(() => {
      const was = before;
      before = repo;
      const sibling =
        was !== null && was !== repo && (was.refs?.worktrees.some((w) => w.repo === repo.id) ?? false);
      const kept = places.get(repo) ?? (sibling && anchor ? { ...anchor, x: graphX } : undefined);
      places.delete(repo);
      const row = kept ? rowOf(kept.id) : -1;
      anchor = kept && row >= 0 ? { id: kept.id, offset: kept.offset } : null;
      scrollTop = anchor ? row * ROW + anchor.offset : 0;
      if (box) box.scrollTop = scrollTop;
      graphX = kept?.x ?? 0;
      const head = sibling ? headTip(repo) : undefined;
      if (head) void tick().then(() => seeHead(head.oid));
    });
  });

  // A checkout here (a branch's double click, its menu, the refs'): its row comes into view the
  // least way, where it is not in view; nothing moves where it is. Not a commit made on it.
  const headTip = (of: RepoState) => of.refs?.tips.find((t) => t.kind === 'head');
  let headSeen = untrack(() => ({ of: repo, name: headTip(repo)?.full ?? null }));
  $effect(() => {
    const tip = headTip(repo);
    const was = headSeen;
    headSeen = { of: repo, name: tip?.full ?? null };
    if (was.of !== repo || was.name === null || !tip || tip.full === was.name || !visible) return;
    untrack(() => void seeHead(tip.oid));
  });
  /** HEAD's commit comes into view the least way, read on until it is there. */
  async function seeHead(oid: string) {
    const of = repo;
    const index = await graph.ensure(oid);
    await tick();
    if (repo !== of) return;
    const row = index >= 0 ? rowOf(oid) : -1;
    if (row >= 0) see(row, false, 0, false, NEAR);
  }

  // ---- The card of what runs, over the rows' corner ----

  /** Between the last row and the card, px. */
  const CLEAR = 8;
  /** The lanes' scroll bar's height, px. */
  const LANES_BAR = 10;
  /**
   * While the card of what runs or ran stands over the rows' corner (OpStatus, beside the graph in
   * the tab), the rows end this much lower, so that the last of them can be scrolled above it; the
   * keys bring a row to above it too.
   */
  let foot = $state(0);
  /**
   * What stands over the rows' foot: the card, and the lanes' scroll bar where they are wider than
   * their column (GraphScroll lies over the rows' last 10 px, so the rows reach the sheet's edge):
   * the last row scrolls above both.
   */
  let under = $derived(foot + (lanes > columns.width('graph') ? LANES_BAR : 0));

  // ---- Find's window, over the rows' top ----

  /** Between the rows' top (the heads' line) and Find's window, px. */
  const FIND_TOP = 4;
  /** Between the box's right and Find's window, px: where the head's Find ends. */
  const FIND_SIDE = 6;
  /** Find's window's width, px: VS Code's; over a narrower graph the graph's less 6 px each side. */
  const FIND_WIDTH = 420;
  /**
   * Find's window's width under which its field has too little room for its words beside the count
   * and Aa and .*, px: those go to its Filters menu.
   */
  const FIND_ONE_ROW = 360;
  /** Find's window's height, px; 0 while it is not there. */
  let findHeight = $state(0);
  /**
   * While Find's window stands over the rows' top, the whole rows it and the least air under it cover,
   * px. The list keeps no room for it: it floats over the rows and moves none (the user's word: Find
   * is a popup and does not change the table). A row the keys or Find bring into view comes under it,
   * but the first rows, which cannot scroll higher, stay under it.
   */
  let cover = $derived(
    find.shown && findHeight > 0 ? Math.ceil((FIND_TOP + findHeight + CLEAR) / ROW) * ROW : 0,
  );
  /** The rows' height, px, and the room under them for the card. */
  let rowsHeight = $derived(Math.max(total, keptHeight) * ROW + under);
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
      // The tab's middle has it beside the graph; a graph on its own, its parent.
      const middle = root?.closest<HTMLElement>('[data-git-middle]') ?? root?.parentElement;
      card = middle?.querySelector<HTMLElement>(':scope > [data-git-card]') ?? null;
      if (card) sizes.observe(card);
      measure();
    });
    return () => {
      sizes.disconnect();
      foot = 0;
    };
  });

  /**
   * A row comes into view, under Find's window and above the card where they are, and its node into
   * the Graph column; `clear`: px it keeps off the edges, or it comes to the middle; `margin`: one
   * out of view comes in the least way, that many px in from the edge it comes in at. Under Find's
   * window the rows go by whole rows: a row's edge stands on the heads' line, and the bits of rows
   * beside the window are their margins, no words cut; where Find went to it (`settle`, its steps
   * and a new search) one in view already settles them so too.
   */
  function see(row: number, middle = false, clear = 0, settle = middle, margin = 0) {
    if (!box) return;
    seeLane(row);
    // The room is what is left between Find's window and the card: it starts `cover` below the
    // list's scroll.
    const top = row * ROW;
    const room = Math.max(ROW, box.clientHeight - under - cover);
    const edge = Math.min(clear, Math.max(0, (room - ROW) / 2));
    const fits = (at: number) => at >= 0 && top >= at + cover + edge && top + ROW <= at + cover + room - edge;
    if (fits(box.scrollTop)) {
      // In view already: under Find's window the rows settle on the nearest whole row that keeps it.
      if (cover === 0 || !settle || box.scrollTop % ROW === 0) return;
      const near = Math.round(box.scrollTop / ROW) * ROW;
      const other = near > box.scrollTop ? near - ROW : near + ROW;
      const to = [near, other].find(fits);
      if (to !== undefined) box.scrollTop = to;
      return;
    }
    if (clear > 0) middle = true;
    // Where the room under the window starts, in the rows; the list scrolls to `cover` above it.
    let to = middle
      ? top - room / 2 + ROW / 2
      : top < box.scrollTop + cover
        ? top - margin
        : top + ROW - room + margin;
    if (cover > 0) to = (middle ? Math.round(to / ROW) : Math.ceil(to / ROW)) * ROW;
    box.scrollTop = Math.max(0, to - cover);
  }

  /** The lanes scroll sideways so that a row's node is in their column. */
  function seeLane(row: number) {
    const cell = cellAt(row);
    if (cell) graphX = laneInView(cell.lane, graphX, columns.width('graph'), lanes);
  }

  // A name of the refs, or a commit from elsewhere: the graph goes there, the least way (`NEAR`);
  // where its row is in view nothing moves.
  $effect(() => {
    const asked = repo.reveal;
    if (!asked || !visible) return;
    untrack(() => void reveal(asked.id));
  });
  async function reveal(id: string) {
    const row = await graph.ensure(id);
    await tick();
    const place = row >= 0 ? rowOf(id) : -1;
    if (place >= 0) see(place, false, 0, false, NEAR);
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
    const row = rowOf(oid);
    const still = repo.selection.kind === 'stash' && repo.selection.oid === oid;
    if (row >= 0 && still) see(row, false, 0, false, NEAR);
  }

  /** The graph's commits from one to the other, both in, without stashes. */
  function between(a: string, b: string): string[] {
    const [i, j] = [graph.indexOf(a), graph.indexOf(b)];
    if (i < 0 || j < 0) return [b];
    return graph.commits
      .slice(Math.min(i, j), Math.max(i, j) + 1)
      .filter((c) => !c.stash && (!hidden || hidden.index.has(c.id)))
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

  /**
   * A click on a row selects it and shows it in the right column, which opens if it was closed; the
   * keys only select, and the column follows them while it shows their pane (GitTab).
   */
  function pick(row: number, event: MouseEvent) {
    select(row, event);
    layout.showColumn(paneOf(repo.selection));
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

  /**
   * To a row and selects it; `middle`: one out of view comes to the middle (Find's steps), `clear`:
   * as one within that many px of an edge.
   */
  function go(row: number, middle = false, clear = 0) {
    if (total === 0) return;
    const asked = Math.max(0, Math.min(total - 1, row));
    // A run of hidden commits is no row to stand on: the keys go past it, the way they went.
    const by = asked < (onRow ? at : lead - 1) ? -1 : 1;
    const past = (from: number, step: number) => {
      let next = from;
      while (next >= 0 && next < total && gapAt(next) !== null) next += step;
      return next >= 0 && next < total ? next : null;
    };
    const next = past(asked, by) ?? past(asked, -by);
    if (next === null) return;
    select(next);
    see(next, middle, clear);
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
    else if (event.key === 'Enter') {
      layout.showColumn(paneOf(repo.selection));
      void focusColumn();
    } else return;
    event.preventDefault();
  }

  /**
   * A commit's or a stash's row pressed: it is read as the button goes down, so that Commit details
   * has it when the click comes and does not show its empty pane between the two. Shift+click and
   * Ctrl+click select rows, not the words on them; the keys stay with the list.
   */
  function onmousedown(event: MouseEvent) {
    if (event.button !== 0) return;
    const pressed =
      event.target instanceof Element ? event.target.closest<HTMLElement>('[data-git-row]') : null;
    const id = pressed?.dataset.gitRow;
    if (id && id !== 'work') repo.readCommit(id);
    if (!(event.shiftKey || event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    box?.focus({ preventScroll: true });
  }

  /** How long Enter waits for the column's pane to show what it was opened on, in ms. */
  const SHOWN_MS = 1000;

  /**
   * Enter: the right column's first control under its head (the tools are the graph's head's), once
   * the pane it opened on shows the selection. Commit details keeps the commit it showed while the
   * one selected is read (`data-git-shows`): a control of that one goes with it, the focus too.
   */
  async function focusColumn() {
    await tick();
    const until = performance.now() + SHOWN_MS;
    for (;;) {
      const column = document.querySelector<HTMLElement>('aside[data-panel][data-panel-place="git"]');
      const shows = column?.querySelector<HTMLElement>('[data-git-shows]')?.dataset.gitShows;
      const first =
        shows === undefined || shows === selectionKey(repo.selection)
          ? column
              ?.querySelector<HTMLElement>('[data-git-scroll]')
              ?.querySelector<HTMLElement>('button:not(:disabled), textarea, [tabindex="0"]')
          : null;
      if (first) return first.focus();
      if (!column || !visible || performance.now() > until) return;
      await new Promise((done) => requestAnimationFrame(done));
    }
  }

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
    select(key === 'work' ? 0 : rowOf(key));
  }
</script>

<div
  bind:this={root}
  class="flex min-h-0 min-w-0 flex-1 flex-col"
  style="{columns.style}; --graph-x: {-graphX}px"
  data-git-graph
  data-git-commits={graph.commits.length}
>
  <ColumnHeads {columns} {heads} ruled data-git-graph-head data-measure="git-graph-head">
    {#snippet cell(id)}
      {#if id === 'graph' && graph.busy && graph.state === 'ready'}
        <span class="grid shrink-0 place-items-center" data-git-graph-busy><Spinner /></span>
      {/if}
    {/snippet}
  </ColumnHeads>
  <!-- The edges stand over the list's box, not in it: they do not scroll with the rows. So does
       Find's window, first in it: Tab goes from the head to it, then to the rows. -->
  <div
    class={['relative flex min-h-0 flex-col', graph.commits.length > 0 ? 'flex-1' : 'shrink-0']}
    data-git-rows-box
  >
    {#if find.shown}
      <FindWindow
        {projectId}
        {repo}
        narrow={columns.room > 0 && Math.min(FIND_WIDTH, columns.room - 2 * FIND_SIDE) < FIND_ONE_ROW}
        rows={box}
        bind:height={findHeight}
      />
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
            data-panel-drives
            data-column-return
            data-git-several={several.size || undefined}
          >
            <!-- Once it fills the box, as high as the box at least, so that the rules reach the
                 island's foot. -->
            <div
              class="relative"
              style:height="{graph.commits.length > 0 ? Math.max(rowsHeight, height) : rowsHeight}px"
            >
              {#each ruled as span (span.from)}
                <div
                  class="pointer-events-none absolute inset-x-0"
                  style:top="{span.from}px"
                  style:height={span.to === null ? undefined : `${span.to - span.from}px`}
                  style:bottom={span.to === null ? '0' : undefined}
                  style:background-image={ruledGround(rules)}
                  aria-hidden="true"
                  data-git-rules
                ></div>
              {/each}
              <div class="absolute inset-x-0" style:top="{from * ROW}px">
                {#each shown as row (row < lead ? 'work' : (commitAt(row)?.id ?? `gap ${row}`))}
                  {@const commit = commitAt(row) ?? null}
                  {@const cell = cellAt(row)}
                  {@const gap = gapAt(row)}
                  {#if cell && gap !== null}
                    <GraphGap
                      id={idOf(row)}
                      cells={cell}
                      top={row * ROW}
                      lanes={laneCount}
                      count={gap}
                      onshow={() => showGap(row)}
                      shift={graphX}
                      room={columns.width('graph')}
                      tones={tones?.at(row)}
                      cursor={onRow && at === row}
                    />
                  {:else if cell && (row < lead || commit)}
                    <GraphRow
                      id={idOf(row)}
                      repo={repo.id}
                      {commit}
                      cells={cell}
                      top={row * ROW}
                      lanes={laneCount}
                      tips={commit && !commit.stash ? tips.get(commit.id) : undefined}
                      {remotes}
                      selected={pickedAt(row)}
                      data-join={joinAt(row)}
                      data-under-head={Math.abs(row * ROW - scrollTop) < 1 ? '' : undefined}
                      marks={commit && !commit.stash && keptAt(row) ? marksAt(commit.subject) : undefined}
                      off={!keptAt(row)}
                      tones={tones?.at(row)}
                      shift={graphX}
                      graphWidth={columns.width('graph')}
                      dirty={dirty && (!hidden || hidden.work)}
                      conflicts={commit ? 0 : repo.groups.conflicts.length}
                      onclick={(event) => pick(row, event)}
                      onpill={pill}
                      onopen={open}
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
      <ContextMenu.Content
        label={t('git.graph.list')}
        long={menu !== null && menu !== 'work' && !('ids' in menu)}
      >
        {#if menu === 'work'}
          <WorkMenu {repo} />
        {:else if menu && 'stash' in menu}
          <RefMenu
            {projectId}
            {repo}
            row={{
              kind: 'stash',
              key: stashKey(menu.stash.oid),
              label: menu.stash.message,
              stash: menu.stash,
            }}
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
    <ColumnEdges {columns} {heads} keys={false} />
    <GraphScroll
      left={columns.width('refs')}
      width={columns.width('graph')}
      {lanes}
      rows={box}
      bind:x={graphX}
    />
  </div>
  {#if hidden && older > 0}
    <div
      class="flex h-8 shrink-0 items-center gap-1 border-t border-line px-3.5 text-label text-faint"
      data-git-hidden-older
    >
      <span class="tabular-nums">
        {older === 1
          ? t('git.graph.hiddenOlder.one')
          : t('git.graph.hiddenOlder', { n: older.toLocaleString('en') })}
      </span>
      <span aria-hidden="true">·</span>
      <Button variant="link" size="sm" onclick={() => (find.hide = false)}>
        {t(older === 1 ? 'git.graph.hiddenShow.one' : 'git.graph.hiddenShow')}
      </Button>
    </div>
  {/if}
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
    <LoadingState data-git-graph-state="loading" />
  {/if}
</div>
