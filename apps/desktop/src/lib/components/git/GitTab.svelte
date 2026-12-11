<script lang="ts">
  // "Git: <repository>": the graph of one checkout, an island of the window's row
  // (layout/island.svelte.ts), the main one (the terminal stands in its foot), under its head of tools:
  // Filters (the refs in popovers: Alt+F) first, the sync ones, Branch (and the branch menu: Alt+B) and
  // the rest, and Find at its end; or why there is none, one island. Each repository has a tab of its
  // own: another one picked at the start of the graph's head opens its tab (lib/git/tabs.ts). The
  // right panel stands beside it, the row's last island, with what the graph selects (Commit details) or the uncommitted changes (Changes). The tab is the container `git`. It opens at
  // once, whatever is known, and never hides itself. The pane is a `[data-pane]`: what scrolls under
  // its head ends on its head's line.
  // Find opens in a window of its own over the graph's rows (Ctrl+F; F3 to the next commit it keeps;
  // GraphView), and filters it whether it shows or a file stands in its place. Another checkout picked: the one
  // that shows stays for a moment, then gives way to a spinner in the middle of the graph's island
  // (its frame stays), until the other's state, names and first commits are read. A file opened in
  // the graph's place leaves the graph so until the file is read; then it takes the whole island, the
  // head of tools too, its own head at the island's top, and closed it gives the head and the graph
  // back as they were (GraphView keeps where its rows were).
  import { tick, untrack } from 'svelte';
  import { Island, LoadingState, Steady } from '@monolith/design-system';
  import { git } from '$lib/git';
  import type { LocalRef } from '$lib/git/api';
  import { dayOf } from '@monolith/design-system/days';
  import { minute } from '$lib/git/minute.svelte';
  import { scopeOf } from '$lib/git/solo';
  import { headCommit, paneOf } from '$lib/git/pane';
  import { closeOverView, roomOverView } from '../shell/panel';
  import { OnScreen } from '$lib/git/onScreen.svelte';
  import { checkOut, whenRead } from '$lib/git/open';
  import { undoable } from '$lib/git/tools';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { comeBack, keepShown, mainOf, openRepoTab, ownRepo, repoTab } from '$lib/git/tabs';
  import { gitUi } from '$lib/git/ui.svelte';
  import type { TabViewProps } from '../shell/registry';
  import BranchMenu from './BranchMenu.svelte';
  import CentreFile from './CentreFile.svelte';
  import { cycleGit } from './cycle';
  import GitState from './GitState.svelte';
  import GitToolbar from './GitToolbar.svelte';
  import GraphView from './GraphView.svelte';
  import NewBranchPopover from './NewBranchPopover.svelte';
  import OpStatus from './OpStatus.svelte';
  import { BRANCHES_CHORD, FILTERS_CHORD, pressed } from './toolbar';
  import { i18n } from '$lib/i18n/index.svelte';
  import { keysMoveFocus } from '$lib/keys/modality';
  import { islands } from '@monolith/design-system/islands';
  import { layout } from '$lib/stores';
  import { GIT_GRAPH_LEAST } from '$lib/stores/layout.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  let projectId = $derived(tab.projectId ?? '');

  // ---- Its repository (lib/git/tabs.ts) ----

  /** The repository it is the tab of; null until the project's list has it, or for none of its own. */
  let own = $derived(ownRepo(tab));
  /** The repository of what the project's Git shows in its tab (a worktree's own repository). */
  let picked = $derived(mainOf(projectId, git.view(projectId, 'tab'))?.key ?? null);
  /** It shows its own repository, not the project's pick: behind another tab, or before it is picked. */
  let apart = $derived(own !== null && (!visible || picked !== own.key));

  /** Its repository came on screen with it and was picked. */
  let came = false;
  /** The repository the project's Git showed when this tab last looked, while it is on screen. */
  let last: string | null = null;
  // On screen it shows its own checkout: what the project's Git shows in its tab where that is of its
  // repository, else what it showed when it was last on screen, else its repository. One picked while
  // it shows has a tab of its own, and this one keeps its own. A tab of no repository takes the one
  // it shows as its own.
  $effect.pre(() => {
    const [on, mine, now] = [visible, own, picked];
    // A worktree of its repository shown in it is kept too.
    void git.view(projectId, 'tab')?.id;
    untrack(() => {
      if (!on || !projectId || tab.kind !== 'git') {
        came = false;
        last = null;
        return;
      }
      if (tab.repo === undefined) {
        const main = mainOf(projectId, git.view(projectId, 'tab'));
        if (main) layout.patch(tab.id, { repo: main.key, title: repoTab(projectId, main).title });
        return;
      }
      const view = git.view(projectId, 'tab');
      if (!came) {
        if (mine === null) return;
        came = true;
        last = mine.key;
        if (now !== mine.key) git.showInTab(projectId, comeBack(projectId, tab.id, mine));
        else if (view) keepShown(tab.id, view.id);
        return;
      }
      if (now !== null && now !== last && now !== tab.repo && view) openRepoTab(projectId, view);
      else if (now === mine?.key && view) keepShown(tab.id, view.id);
      last = now;
    });
  });

  /** The checkout it shows: its own repository apart, else what the project's Git shows in its tab. */
  function shownHere(): RepoState | null {
    if (own !== null && apart) return own.problem === null ? (git.repo(own.id) ?? null) : null;
    return git.shown(projectId, 'tab');
  }

  // A tab that opens shows the graph with the uncommitted changes selected and the right column as
  // the user left it, unless the click that opened it asked for a commit or a file of it: a commit or
  // a stash it asked for shows in Commit details.
  untrack(() => {
    const opened = shownHere();
    const aimed = opened !== null && gitUi.aimed === opened.id;
    if (opened && !aimed) {
      opened.select({ kind: 'work' });
      opened.centre = null;
    }
    if (aimed && paneOf(opened.selection) === 'commit') layout.showColumn('commit');
    gitUi.aimed = null;
  });
  $effect(() => {
    if (visible && projectId) return git.attach(projectId);
  });

  let view = $derived(own !== null && apart ? own : git.view(projectId, 'tab'));
  /** The checkout picked: it is read, and shows once its first reads are here. */
  let asked = $derived(shownHere());
  const onScreen = new OnScreen(() => asked, 'tab');
  let repo = $derived(onScreen.repo);
  let several = $derived(git.repositories(projectId).length > 1);
  $effect(() => {
    if (visible && asked) return asked.look('tab');
  });
  /** The column's pane of what the graph selected when it was last seen. */
  let paneSeen: 'changes' | 'commit' | null = null;
  // A click on a row lays its pane over the right column (GraphView, RefsList: layout.showColumn);
  // what the graph selects by itself (the keys, Find, a commit made, another checkout) changes the
  // column's pane only while it shows the selection's own one. Commit details never shows the
  // uncommitted changes: asked for with them selected (its command) it selects HEAD's commit, and
  // before the first commit it is Changes.
  $effect(() => {
    const now = repo ? paneOf(repo.selection) : null;
    const shown = layout.panelShown;
    const head = repo ? headCommit(repo) : null;
    const known = repo?.head != null;
    const before = paneSeen;
    paneSeen = now;
    if (!visible || !repo || now === null) return;
    untrack(() => {
      if (before !== null && before !== now) whenRead(repo, () => layout.followColumn(before, now));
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
  /** The checkout that shows gave way to the other's wait. */
  let away = $state(false);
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
   * Where the right panel stands open over the tab (the content too narrow for it docked), the room
   * the tab leaves it at its right: the graph ends beside it instead of under it, its least width
   * left (the panel is no wider there: `layout.panelSize`). While the tab gives it room, a click in
   * the tab does not close it (`data-panel-drives`): nothing of the tab is under it, and closing it
   * would move what the click was on.
   */
  let under = $derived(visible ? Math.max(0, Math.min(roomOverView(), whole - GIT_GRAPH_LEAST)) : 0);
  // The graph's island is the main one, where the terminal stands, while the tab shows the graph; the
  // right panel beside the tab is the shell's.
  $effect(() => {
    if (!visible || !repo) return;
    return islands.claim({ left: 0, right: under });
  });

  let request = $derived(gitUi.newBranch && gitUi.newBranch.repo === repo ? gitUi.newBranch : null);
  let onto = $derived(gitUi.onto && gitUi.onto.repo === repo ? gitUi.onto : null);

  /**
   * "Check out a branch", Alt+B or the branch in the Changes window's head: the branch menu under that
   * branch while the window shows, else at the head's Branch tool, else at its ⋯ that holds it, else,
   * a file in the graph's place, under that file's head.
   */
  let switchAt = $state<HTMLElement | null>(null);
  $effect(() => {
    void filed;
    if (!visible || !root || !repo || gitUi.branches !== repo.id) {
      switchAt = null;
      return;
    }
    switchAt =
      document.querySelector<HTMLElement>('aside[data-panel="changes"] [data-git-branch="button"]') ??
      root.querySelector<HTMLElement>('[data-git-toolbar] [data-git-tool="branch"]') ??
      root.querySelector<HTMLElement>('[data-git-toolbar] [data-git-tool="more"]') ??
      root.querySelector<HTMLElement>('[data-git-middle] [data-pane-head]');
  });
  // The tab gone from the screen takes its lists with it.
  $effect(() => {
    if (visible || !repo) return;
    untrack(() => {
      if (gitUi.refs === repo.id) gitUi.refs = null;
      if (gitUi.branches === repo.id) gitUi.branches = null;
    });
  });

  function pickBranch(branch: LocalRef) {
    if (repo && !branch.current) checkOut(projectId, repo, branch.name);
  }

  const inField = (event: KeyboardEvent) =>
    event.target instanceof Element &&
    event.target.closest('input, textarea, [contenteditable="true"]') !== null;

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
    if (event.key === 'F6' && plain) cycleGit(event.shiftKey ? -1 : 1);
    else if (event.key === 'F5' && plain) {
      void repo.refresh(true);
      void git.rescan(projectId);
    } else if (ctrl && !event.shiftKey && event.code === 'KeyF') find();
    else if (event.key === 'F3' && !event.ctrlKey && !event.altKey && !event.metaKey)
      repo.find.step(event.shiftKey ? -1 : 1);
    else if (inField(event)) return;
    else if (pressed(event, BRANCHES_CHORD)) gitUi.branches = gitUi.branches === repo.id ? null : repo.id;
    else if (pressed(event, FILTERS_CHORD)) gitUi.refs = gitUi.refs === repo.id ? null : repo.id;
    else if (event.key === 'Escape') {
      // The right column standing over the graph gives way first; then what runs on a pill or a
      // node stops, as its × would; then the selection goes back. The key moved the focus: the
      // rows' ring shows, after a click too.
      const run = repo.live.stoppable;
      const over = closeOverView();
      if (!over && run) repo.cancel(run);
      else if (over || repo.back()) {
        keysMoveFocus();
        void tick().then(() => root?.querySelector<HTMLElement>('[data-git-rows]')?.focus());
      } else return;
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
  data-git-tab={projectId}
  data-own-esc
  {onkeydown}
>
  {#if repo}
    {@const shown = repo}
    <!-- Another checkout on its way: its wait in the graph's island, whose frame stays. -->
    <Steady of={{ value: shown, pending: onScreen.switching }} hides={false} bind:late={away}>
      {#snippet children(repo)}
        <div class="relative flex min-h-0 flex-1">
          <!-- The graph's island, the main one: its head of tools at its top, then the graph (Find's
               window over its rows while it is open), and in its corner the card of what runs or ran;
               or a file in the place of both, its own head at the top. A file opened is laid out unseen
               under them until it is read, then takes their place. -->
          <Island main class="flex-1" data-git-graph-island>
            <div
              class={['relative flex min-h-0 min-w-0 flex-1 flex-col', away && 'give-way']}
              data-git-middle
              data-pane
            >
              {#if !filed}<GitToolbar {projectId} {repo} />{/if}
              {#if repo.centre}
                <!-- Once it shows, Esc in the right column comes back to it, as to the graph. -->
                <div
                  class={filed ? 'contents' : 'invisible absolute inset-0 flex flex-col'}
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
              {#if away}
                <!-- Seen over the island's body, which is not. -->
                <LoadingState scale="page" after={0} class="visible absolute inset-0" data-steady-late />
              {/if}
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
        {projectId}
        anchor={switchAt}
        keep={switchAt}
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
