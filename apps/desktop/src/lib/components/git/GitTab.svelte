<script lang="ts">
  // "Git: <project>": two panes of one checkout, each an island of the window's row
  // (layout/island.svelte.ts): the refs and the graph, 8 px of the frame between them and no line,
  // each with its own head of one height (the refs' filter; the tools, sync ones first); or why there
  // is none, one island. The right panel stands beside them, the row's last island, with what the
  // graph selects (Commit details) or the uncommitted changes (Changes). The graph's is the main
  // island: the terminal stands in its foot. The tab's own width decides (the container `git`): in a
  // narrow one the refs are not shown, and in wide content they give the graph the width its head of
  // tools keeps its words at (git/columns.ts). It opens at once, whatever is known, and never hides
  // itself. The refs' edge is the frame beside them and moves. Each pane is a `[data-pane]`: what
  // scrolls under its head ends on a line there (`scrollEdge`).
  // Find opens in a strip under the graph's head of tools (Ctrl+F; F3 to the next commit it keeps),
  // and filters it whether it shows or a file stands in its place. Another checkout picked: the one
  // that shows stays, a line along the top of the graph's island past a moment, until the other's
  // state, names and first commits are read. A file opened in the graph's place leaves the graph so until the file
  // is read.
  import { tick, untrack } from 'svelte';
  import { Island, IslandGap, LateLine, Steady } from '$lib/components/ui';
  import { git } from '$lib/git';
  import type { LocalRef } from '$lib/git/api';
  import { gitColumns, REFS_SHOWN } from '$lib/git/columns';
  import { dayOf } from '$lib/days';
  import { minute } from '$lib/git/minute.svelte';
  import { scopeOf } from '$lib/git/solo';
  import { headCommit, paneOf } from '$lib/git/pane';
  import { closeOverView } from '../shell/panel';
  import { OnScreen } from '$lib/git/onScreen.svelte';
  import { checkOut } from '$lib/git/open';
  import { undoable } from '$lib/git/tools';
  import { gitUi } from '$lib/git/ui.svelte';
  import type { TabViewProps } from '../shell/registry';
  import BranchMenu from './BranchMenu.svelte';
  import CentreFile from './CentreFile.svelte';
  import FindStrip from './find/FindStrip.svelte';
  import GitState from './GitState.svelte';
  import GitToolbar from './GitToolbar.svelte';
  import GraphView from './GraphView.svelte';
  import NewBranchPopover from './NewBranchPopover.svelte';
  import OpStatus from './OpStatus.svelte';
  import RefsColumn from './RefsColumn.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { ISLAND_GAP, islands } from '$lib/layout/island.svelte';
  import { layout } from '$lib/stores';
  import { GIT_GRAPH_LEAST, PANES } from '$lib/stores/layout.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let projectId = $derived(tab.projectId ?? '');
  // A tab that opens shows the graph with the uncommitted changes selected and Changes in the right
  // column, unless the click that opened it asked for a commit or a file of it: a commit or a stash
  // it asked for shows in Commit details.
  untrack(() => {
    const opened = git.shown(tab.projectId ?? '', 'tab');
    const aimed = opened !== null && gitUi.aimed === opened.id;
    if (opened && !aimed) {
      opened.select({ kind: 'work' });
      opened.centre = null;
    }
    if (aimed && paneOf(opened.selection) === 'commit') layout.showColumn('commit');
    else layout.gitPanelAtWork();
    gitUi.aimed = null;
  });
  $effect(() => {
    if (visible && projectId) return git.attach(projectId);
  });

  let view = $derived(git.view(projectId, 'tab'));
  /** The checkout picked: it is read, and shows once its first reads are here. */
  let asked = $derived(git.shown(projectId, 'tab'));
  const onScreen = new OnScreen(() => asked, 'tab');
  let repo = $derived(onScreen.repo);
  let several = $derived(git.repositories(projectId).length > 1);
  $effect(() => {
    if (visible && asked) return asked.look('tab');
  });
  /** The column's pane of what the graph selected when it was last seen. */
  let paneSeen: 'changes' | 'commit' | null = null;
  // What the graph selects by itself (the keys, Find, a commit made, another checkout) changes the
  // right column's pane only while it shows the selection's own one; a click shows it (GraphView,
  // RefsColumn). Commit details never shows the uncommitted changes: shown with them selected (its
  // button, Ctrl+Alt+B) it selects HEAD's commit, and before the first commit it is Changes.
  $effect(() => {
    const now = repo ? paneOf(repo.selection) : null;
    const shown = layout.panelShown;
    const head = repo ? headCommit(repo) : null;
    const known = repo?.head != null;
    const before = paneSeen;
    paneSeen = now;
    if (!visible || !repo || now === null) return;
    untrack(() => {
      if (before !== null && before !== now) layout.followColumn(before, now);
      if (shown !== 'commit' || now !== 'changes' || layout.panelShown !== 'commit') return;
      if (head !== null) repo.show(head);
      else if (known) layout.followColumn('commit', 'changes');
    });
  });
  /**
   * The file in the graph's place was read since it was opened: until then the graph stays, as it
   * was, and the file is laid out unseen under it.
   */
  let fileShown = $state(false);
  $effect.pre(() => {
    if (!repo?.centre) fileShown = false;
  });
  /** A file stands in the graph's place. */
  let filed = $derived(Boolean(repo?.centre) && fileShown);
  // While the tab shows, Find reads the commits it keeps from where the branches' focus says, and
  // again when the day turns: a rolling time ("the last 2 weeks") moves with today.
  let today = $derived(dayOf(minute.now));
  $effect(() => {
    if (visible) return minute.follow();
  });
  $effect(() => {
    const refs = repo?.refs;
    void today;
    if (visible && repo && refs)
      repo.find.follow(scopeOf(repo.focus, refs.tips, refs.locals, repo.graph.head));
  });

  let root = $state<HTMLElement>();
  /**
   * The tab's whole width: the content's less the right panel docked beside it. Until it is measured,
   * the content's.
   */
  let measured = $state(0);
  let whole = $derived(measured > 0 ? measured : layout.contentWidth);
  /**
   * Where the right panel floats open over the tab (the content too narrow for it docked), the room
   * the tab leaves it at its right: the graph ends beside it instead of under it, its least width
   * left (the panel is no wider there: `layout.panelSize`), and the refs give way. While the tab
   * gives it room, a click in the tab does not close it (`data-panel-drives`): nothing of the tab is
   * under it, and closing it would move what the click was on.
   */
  let under = $derived(
    visible && layout.floats && layout.panelShown !== null
      ? Math.max(0, Math.min(layout.panelSize + ISLAND_GAP, whole - GIT_GRAPH_LEAST))
      : 0,
  );
  /** The tab's own width: what its panes have. */
  let own = $derived(whole - under);
  /** The refs show where the tab has room for them (as `@max-[528px]/git` hides them). */
  let refsShown = $derived(own >= REFS_SHOWN);
  let widths = $derived(gitColumns(own, layout.contentWidth, { refs: layout.paneWidth('gitRefs') }));
  // The graph's island is the main one, where the terminal stands, while the tab shows its panes; the
  // right panel beside the tab is the shell's.
  $effect(() => {
    if (!visible || !repo) return;
    return islands.claim({ left: refsShown ? widths.refs + ISLAND_GAP : 0, right: under });
  });
  /** The edge let go where the tab would put it is not kept: the refs follow the window again. */
  const keep = (width: number) => layout.setPaneWidth('gitRefs', width === widths.refsAuto ? null : width);

  let request = $derived(gitUi.newBranch && gitUi.newBranch.repo === repo ? gitUi.newBranch : null);
  let onto = $derived(gitUi.onto && gitUi.onto.repo === repo ? gitUi.onto : null);

  /**
   * "Check out a branch": the branches' list at the refs' filter, or where they are not shown at the
   * branch's switcher in the graph's head, else at Branch.
   */
  let switchAt = $state<HTMLElement | null>(null);
  $effect(() => {
    if (!visible || !root || !repo || gitUi.branches !== repo.id) {
      switchAt = null;
      return;
    }
    const seen = (el: HTMLElement | null) => (el && el.offsetParent !== null ? el : null);
    switchAt =
      seen(root.querySelector<HTMLElement>('[data-git-refs] input')) ??
      seen(root.querySelector<HTMLElement>('[data-git-toolbar] [data-git-branch]')) ??
      root.querySelector<HTMLElement>('[data-git-tool="branch"]');
  });

  function pickBranch(branch: LocalRef) {
    if (repo && !branch.current) checkOut(projectId, repo, branch.name);
  }

  const inField = (event: KeyboardEvent) =>
    event.target instanceof Element &&
    event.target.closest('input, textarea, [contenteditable="true"]') !== null;

  /**
   * The refs, the graph and the right column while it shows, for F6: each one's content, not the
   * tools of its head (F6 in the column comes back to the graph: RightPanel).
   */
  function columns(): HTMLElement[] {
    const of = (selector: string) => root?.querySelector<HTMLElement>(selector) ?? null;
    const first = (el: Element | null | undefined) =>
      el?.querySelector<HTMLElement>('[tabindex="0"], button:not(:disabled), textarea') ?? null;
    const refs = of('[data-git-refs]');
    const column = document.querySelector<HTMLElement>('aside[data-panel][data-panel-place="git"]');
    return [
      refs && refs.offsetParent !== null ? refs.querySelector<HTMLElement>('[role="listbox"]') : null,
      of('[data-git-rows]') ?? first(of('[data-git-file]')),
      first(column?.querySelector('[data-git-scroll]')) ?? first(column?.querySelector('[data-panel-body]')),
    ].filter((el): el is HTMLElement => el !== null);
  }

  function cycle(step: 1 | -1) {
    const all = columns();
    const here = all.findIndex((el) => {
      const part = el.closest('[data-git-refs], [data-git-graph], [data-git-file], aside[data-panel]');
      return part?.contains(document.activeElement) ?? false;
    });
    all[here < 0 ? 0 : (here + step + all.length) % all.length]?.focus();
  }

  /** Find opens, its text field with the focus. */
  function find() {
    if (!repo) return;
    repo.centre = null;
    repo.find.open();
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || !repo) return;
    const ctrl = (event.ctrlKey || event.metaKey) && !event.altKey;
    const plain = !event.ctrlKey && !event.altKey && !event.metaKey;
    if (event.key === 'F6' && plain) cycle(event.shiftKey ? -1 : 1);
    else if (event.key === 'F5' && plain) {
      void repo.refresh(true);
      void git.rescan(projectId);
    } else if (ctrl && !event.shiftKey && event.code === 'KeyF') find();
    else if (event.key === 'F3' && !event.ctrlKey && !event.altKey && !event.metaKey)
      repo.find.step(event.shiftKey ? -1 : 1);
    else if (inField(event)) return;
    else if (event.key === 'Escape') {
      // The right column standing over the graph gives way first.
      if (!closeOverView() && !repo.back()) return;
      void tick().then(() => root?.querySelector<HTMLElement>('[data-git-rows]')?.focus());
    } else if (ctrl && event.code === 'KeyZ') {
      if (event.shiftKey) redo();
      else undo();
    } else if (ctrl && !event.shiftKey && event.code === 'KeyY') redo();
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // The keys do what the tools would; a tool that is off does nothing.
  function undo() {
    if (repo && undoable(repo.detail, 'undo') && !repo.busy('index')) void repo.undo();
  }
  function redo() {
    if (repo && undoable(repo.detail, 'redo') && !repo.busy('index')) void repo.redo();
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions (the keys of everything inside) -->
<div
  bind:this={root}
  bind:clientWidth={measured}
  class="@container/git flex h-full min-h-0 flex-col"
  style:padding-right={under > 0 ? `${under}px` : undefined}
  data-panel-drives={under > 0 ? '' : undefined}
  style:--git-refs="{widths.refs}px"
  data-git-tab={projectId}
  data-own-esc
  {onkeydown}
>
  {#if repo}
    {@const shown = repo}
    <!-- Another checkout on its way: its late line along the graph's island, not across the frame. -->
    <Steady of={{ value: shown, pending: onScreen.switching }} late={false}>
      {#snippet children(repo)}
        <div class="relative flex min-h-0 flex-1">
          <RefsColumn {projectId} {repo} />
          <IslandGap
            class="@max-[528px]/git:hidden"
            axis="x"
            label={t('git.ref.width')}
            value={widths.refs}
            min={PANES.gitRefs.min}
            max={widths.refsMax}
            default={widths.refsAuto}
            onchange={(width) => layout.setPaneWidth('gitRefs', width, false)}
            onend={keep}
            onreset={() => layout.setPaneWidth('gitRefs', null)}
            data-git-edge="refs"
          />
          <!-- The graph's island, the main one: its head of tools at its top, Find's strip under it
               while it is open, then the graph or a file in its place, and in its corner the card of
               what runs or ran. A file opened is laid out unseen under the graph until it is read,
               then takes its place. -->
          <Island main class="flex-1" data-git-graph-island>
            {#if onScreen.switching}<LateLine />{/if}
            <div class="relative flex min-h-0 min-w-0 flex-1 flex-col" data-git-middle data-pane>
              <GitToolbar {projectId} {repo} />
              {#if !filed && repo.find.shown}<FindStrip {projectId} {repo} />{/if}
              {#if repo.centre}
                <!-- Once it shows, Esc in the right column comes back to it, as to the graph. -->
                <div
                  class={filed ? 'contents' : 'invisible absolute inset-x-0 top-11 bottom-0 flex flex-col'}
                  inert={!filed || undefined}
                  data-git-file-coming={filed ? undefined : ''}
                  data-column-return={filed ? '' : undefined}
                >
                  <CentreFile
                    {projectId}
                    {repo}
                    centre={repo.centre}
                    {visible}
                    onclose={() => repo.back()}
                    onshown={() => (fileShown = true)}
                  />
                </div>
              {/if}
              {#if !filed}
                <Steady of={{ value: repo, pending: repo.centre !== null }}>
                  {#snippet children(repo)}
                    <GraphView {projectId} {repo} {visible} />
                  {/snippet}
                </Steady>
              {/if}
              <OpStatus {projectId} {repo} look="card" />
            </div>
          </Island>
        </div>
      {/snippet}
    </Steady>
    {#if request}
      {@const asked = request}
      <NewBranchPopover
        repo={asked.repo}
        start={asked.start}
        from={asked.from}
        anchor={asked.anchor}
        align={asked.align}
        offset={asked.align === 'center' ? 10 : 4}
        bind:open={
          () => visible,
          (on) => {
            if (!on) gitUi.newBranch = null;
          }
        }
      />
    {/if}
    {#if switchAt}
      {@const shown = repo}
      <BranchMenu
        repo={shown}
        mode="switch"
        anchor={switchAt}
        bind:open={
          () => true,
          (on) => {
            if (!on) gitUi.branches = null;
          }
        }
        onpick={pickBranch}
        onremote={(remote, branch) => shown.switchTo({ kind: 'remote', remote, name: branch })}
        oncreate={(branch) => void shown.branch(branch)}
      />
    {/if}
    {#if onto}
      {@const asked = onto}
      <BranchMenu
        repo={asked.repo}
        mode="pick"
        title={t('git.pick.onto')}
        anchor={asked.anchor}
        bind:open={
          () => visible,
          (on) => {
            if (!on) gitUi.onto = null;
          }
        }
        onpick={(branch) =>
          void asked.repo.act({ op: 'cherryPick', commit: asked.commit, onto: branch.name })}
      />
    {/if}
  {:else}
    <!-- One island: the head alone over what is wrong, where another repository can be chosen in it. -->
    <Island main class="flex-1">
      {#if several}<GitToolbar {projectId} repo={null} />{/if}
      <GitState {projectId} where="tab" view={view?.problem ? view : null} />
    </Island>
  {/if}
</div>
