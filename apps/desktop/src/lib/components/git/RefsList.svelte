<script lang="ts">
  // The refs of a checkout, the list of the Git head's Filters popover: every group's rows under its
  // heading, how many it holds beside its name, the groups parted by air (what is typed shows the
  // rows of every group it matches so); or (`only`) one group's rows, its heading for a screen reader
  // alone, a remote's branches under their remote's name (each its branch's name alone). What the
  // popover's filter holds (`filter`) is bold where it stands in each name. Its rows scroll in the
  // popover. A click selects, the graph goes there and the right column shows it (the arrows only
  // select), and the popover stays; a double click or Enter does what the row is for, and what goes
  // on elsewhere (a checkout, a page, a dialog, Find) closes it (`ondone`). A branch's row has its
  // Solo and Hide switches; Space and Shift+Space are theirs for the row the keys are at. While
  // branches are in Solo the others' names are muted: the graph leaves them out. A group draws its
  // first rows, and more as its end comes into sight or the keys go there. A filter no name matches
  // offers to search the commits for it (Find). Esc in the filter clears it, then closes the popover.
  // Typing in the list goes to the popover's filter (`field`); ← from the list or the filter's start
  // goes back where it came from (`onback`).
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import { ContextMenu, CutText, ErrorState, LoadingState, Menu, Pressable } from '@monolith/design-system';
  import { Search } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { gitDialogs } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import { openPr, openRef } from '$lib/git/open';
  import {
    chatsIn,
    commitOf,
    heldOf,
    hitOf,
    refGroups,
    type GroupId,
    type RefRow as Row,
  } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusKeyOf, hideToggled, soloToggled } from '$lib/git/solo';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { keysMoveFocus } from '$lib/keys/modality';
  import { app, layout } from '$lib/stores';
  import { cn } from '@monolith/design-system/utils';
  import RefMenu from './RefMenu.svelte';
  import RefRow from './RefRow.svelte';
  import RemoteMenu from './RemoteMenu.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** What a row was for goes on elsewhere (a checkout, a page, a dialog, Find): the popover closes. */
    ondone?: () => void;
    /** That group's rows alone, its heading for a screen reader. */
    only?: GroupId;
    /** The arrow back (←) from the list, or from the start of the filter: where it came from. */
    onback?: () => void;
    /** The popover's filter: typing in the list goes there. */
    field?: HTMLInputElement | null;
    /** What the filter holds. */
    filter?: string;
    /** The list box, for the popover to give it the focus. */
    listbox?: HTMLElement | null;
  }

  let {
    projectId,
    repo,
    ondone,
    only,
    onback,
    field = null,
    filter = $bindable(''),
    listbox = $bindable(null),
  }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();

  /** A menu's row: 30 high, 6 round, its words 10 in and 10 after its icon. */
  const ROW = 'min-h-row gap-icon rounded-sm ps-row-x pe-row-end';
  /** A menu's words over a group of rows: 22 high, quiet, its lines 18 at every size of the words. */
  const LABEL = 'flex h-row-label items-end px-row-x pb-1 text-caption leading-line text-muted';

  let list = $state<HTMLElement>();
  $effect(() => {
    listbox = list ?? null;
  });
  /** The row the keys are at. */
  let cursor = $state<string | null>(null);

  let prs = $derived({
    list: repo.prs,
    loading: repo.prsLoading,
    connected: repo.detail?.remotes.some((r) => r.hostId !== null) ?? false,
  });
  let unborn = $derived(repo.head?.kind === 'unborn' ? repo.head.branch : null);
  let groups = $derived(
    repo.refs
      ? refGroups(repo.refs, prs, filter, unborn).filter((g) => only === undefined || g.id === only)
      : [],
  );
  let rows = $derived(groups.flatMap((g) => g.rows));
  let at = $derived(rows.findIndex((r) => r.key === (cursor ?? repo.ref)));
  const idOf = (row: Row | undefined) => (row ? `${uid}-${rows.indexOf(row)}` : undefined);

  /** Rows a group draws at first, and how many more each time its end comes near. */
  const STEP = 40;
  /** How near, px. */
  const NEAR = 160;
  /** What each group was asked to draw beyond its first rows, for what is typed now. */
  let asked = $state.raw<{ filter: string; counts: Partial<Record<GroupId, number>> }>({
    filter: '',
    counts: {},
  });
  const countOf = (id: GroupId) => (asked.filter === filter ? (asked.counts[id] ?? STEP) : STEP);
  /** The rows each group draws: the row the keys are at, or the selected one, among them. */
  let drawn = $derived(
    groups.map((group) => {
      const here = group.rows.findIndex((r) => r.key === rows[at]?.key);
      const count = Math.max(countOf(group.id), here + 1);
      return { group, count, rows: group.rows.slice(0, count), all: count >= group.rows.length };
    }),
  );
  function more(id: GroupId, count: number) {
    const counts = asked.filter === filter ? asked.counts : {};
    asked = { filter, counts: { ...counts, [id]: count + STEP } };
  }
  /**
   * After a group's drawn rows: asks for more once it is near the foot of its rows, and again after
   * each step while it still is (`count` gives a new one).
   */
  const nearEnd =
    (id: GroupId, count: number): Attachment<HTMLElement> =>
    (el) => {
      if (typeof IntersectionObserver === 'undefined') return;
      const seen = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) more(id, count);
        },
        {
          root: el.closest('[data-menu-scroll]'),
          rootMargin: `0px 0px ${NEAR}px 0px`,
        },
      );
      seen.observe(el);
      return () => seen.disconnect();
    };

  /**
   * How many a group holds, beside its name ("401+" where Git lists no more tags); none where it
   * holds only a row that says how it stands (`heldOf`).
   */
  function figureOf(group: { id: GroupId; rows: readonly Row[] }): string | null {
    const n = heldOf(group);
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }
  let prLabel = $derived<MessageKey>(repo.prs?.label === 'mergeRequests' ? 'git.pr.merges' : 'git.pr.pulls');
  let labels = $derived<Readonly<Record<GroupId, MessageKey>>>({
    local: 'git.ref.local',
    remote: 'git.ref.remote',
    prs: prLabel,
    worktrees: 'git.ref.worktrees',
    stashes: 'git.ref.stashes',
    tags: 'git.ref.tags',
  });
  /**
   * The graph goes to the row's commit, or its stash; `show`: a click or Enter, which shows it in the
   * right column too, opened if it was closed (the arrows only select).
   */
  function select(row: Row, show = false) {
    cursor = row.key;
    if (row.kind === 'stash') repo.select({ kind: 'stash', oid: row.stash.oid }, row.key);
    else {
      const id = commitOf(row);
      if (id !== null) repo.show(id, row.key);
    }
    if (repo.centre) repo.centre = null;
    if (show && repo.ref === row.key) layout.showColumn('commit');
  }

  /** The other worktree a local branch's row is checked out in. */
  const elsewhereOf = (row: Row) =>
    row.kind === 'local' && row.branch.worktree !== null
      ? (repo.refs?.worktrees.find((w) => w.branch === row.branch.name && !w.shown) ?? null)
      : null;

  /** The chats in a worktree's row, or in the worktree a local branch's row is checked out in. */
  function chatsOf(row: Row) {
    const worktree = row.kind === 'worktree' ? row.worktree : elsewhereOf(row);
    return worktree ? chatsIn(worktree, app.sessions) : [];
  }

  /** Whether a row's branch is in Solo, or hidden, in the graph. */
  function focusedOf(row: Row): 'solo' | 'hide' | null {
    const key = focusKeyOf(row);
    return key !== null && repo.focus?.names.includes(key) ? repo.focus.mode : null;
  }

  /** A branch's row while others are in Solo: the graph leaves it out. */
  function outOf(row: Row): boolean {
    const key = focusKeyOf(row);
    return key !== null && repo.focus?.mode === 'solo' && !repo.focus.names.includes(key);
  }

  /** A remote's branch that starts its remote's run, under one group's heading: its remote's name. */
  function remoteOver(shown: readonly Row[], i: number): string | null {
    const row = shown[i];
    if (only !== 'remote' || row?.kind !== 'remote') return null;
    const before = shown[i - 1];
    return before?.kind === 'remote' && before.remote === row.remote ? null : row.remote;
  }

  /** A branch's row: its Solo and Hide switches. */
  function switchesOf(row: Row): { onsolo?: () => void; onhide?: () => void } {
    const key = focusKeyOf(row);
    if (key === null) return {};
    return {
      onsolo: () => (repo.focus = soloToggled(repo.focus, key)),
      onhide: () => (repo.focus = hideToggled(repo.focus, key)),
    };
  }

  /** Rows that do something at once, instead of being selected. */
  const acts = (row: Row) => ['pr', 'addRemote', 'prsFailed', 'prsSignIn'].includes(row.kind);

  function press(row: Row) {
    list?.focus({ preventScroll: true });
    if (row.kind === 'prsLoading') return;
    if (!acts(row)) return select(row, true);
    cursor = row.key;
    if (row.kind === 'prsFailed') return void repo.refresh(true);
    if (row.kind === 'pr') openPr(projectId, repo.detail?.remotes ?? [], row.pr);
    else if (row.kind === 'addRemote') gitDialogs.open({ kind: 'addRemote', repo });
    else if (row.kind === 'prsSignIn') signIn(row.scope);
    ondone?.();
  }

  /**
   * Connect a host for the repository's profile, at the remote the requests come from; a sign-in
   * that may not list them starts on an access token.
   */
  function signIn(scope: boolean) {
    const remotes = repo.detail?.remotes ?? [];
    const hostId = repo.prs?.hostId ?? null;
    // The list is of the branch's remote, else origin, else the only one (as the core reads it).
    const named = (name: string | undefined) => remotes.find((r) => r.name === name);
    const remote =
      remotes.find((r) => hostId !== null && r.hostId === hostId) ??
      named(repo.detail?.upstream?.remote) ??
      named('origin') ??
      (remotes.length === 1 ? remotes[0] : undefined);
    const identity = gitProfiles.identityOf(repo);
    gitProfiles.signIn(identity?.profileId ?? null, {
      ...(remote?.kind ? { kind: remote.kind } : {}),
      ...(remote ? { address: remote.pushAddress ?? remote.address } : {}),
      repo: repo.id,
      ...(scope ? { method: 'token' as const } : {}),
    });
  }

  /** What the row is for. */
  function act(row: Row) {
    if (row.kind === 'local' || row.kind === 'remote' || row.kind === 'worktree') {
      openRef(projectId, repo, row);
      ondone?.();
    } else press(row);
  }

  function remove(row: Row) {
    // The core asks before a branch goes.
    if (row.kind === 'local' && !row.branch.current)
      void repo.act({ op: 'branchDelete', name: row.branch.name });
    else if (row.kind === 'remote')
      void repo.act({ op: 'remoteBranchDelete', remote: row.remote, name: row.branch.name });
    else if (row.kind === 'stash') gitDialogs.open({ kind: 'dropStash', repo, stash: row.stash });
    else if (row.kind === 'tag') gitDialogs.open({ kind: 'deleteTag', repo, name: row.tag.name });
  }

  async function go(to: number) {
    const row = rows[Math.max(0, Math.min(rows.length - 1, to))];
    if (!row) return;
    if (acts(row) || row.kind === 'prsLoading') cursor = row.key;
    else select(row);
    await tick();
    document.getElementById(idOf(row) ?? '')?.scrollIntoView({ block: 'nearest' });
  }

  function onkeydown(event: KeyboardEvent) {
    const row = rows[at];
    const ctrl = event.ctrlKey || event.metaKey || event.altKey;
    if (event.key === 'ArrowDown') void go(at + 1);
    else if (event.key === 'ArrowUp') void go(at < 0 ? 0 : at - 1);
    else if (event.key === 'Home') void go(0);
    else if (event.key === 'End') void go(rows.length - 1);
    else if (event.key === 'Enter' && row && !event.repeat) act(row);
    else if (event.key === 'Delete' && row) remove(row);
    else if (event.key === ' ' && row && focusKeyOf(row) !== null && !event.repeat) {
      const { onsolo, onhide } = switchesOf(row);
      (event.shiftKey ? onhide : onsolo)?.();
    } else if (event.key === 'ArrowLeft' && onback) onback();
    else if (event.key === 'F2' && row?.kind === 'local')
      gitDialogs.open({ kind: 'renameBranch', repo, name: row.branch.name });
    else if (!ctrl && event.key.length === 1 && event.key !== ' ') {
      // Typing goes to the filter, the character too.
      field?.focus();
      return;
    } else return;
    event.preventDefault();
  }

  /** The commits are searched for what no name matched: Find opens with it. */
  function searchCommits() {
    const text = filter.trim();
    if (text === '') return;
    repo.centre = null;
    repo.find.searchText(text);
    ondone?.();
  }

  /**
   * The keys go into the list: to the row it is at, else to its first, which they are at without
   * selecting it (the graph stays where it is until they move).
   */
  export function enter() {
    keysMoveFocus();
    list?.focus();
    if (at < 0 && rows[0]) cursor = rows[0].key;
  }

  /** The keys of the popover's filter. */
  export function fieldKey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    onfilterkey(event);
  }

  function onfilterkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.key === 'Escape') {
      // Cleared, the next Esc closes the popover.
      if (filter === '') return;
      event.preventDefault();
      event.stopPropagation();
      filter = '';
    } else if (event.key === 'ArrowDown' && rows.length > 0) {
      event.preventDefault();
      keysMoveFocus();
      list?.focus();
      void go(0);
    } else if (event.key === 'Enter' && rows[0]) {
      event.preventDefault();
      press(rows[0]);
    } else if (event.key === 'Enter' && rows.length === 0) {
      event.preventDefault();
      searchCommits();
    } else if (
      event.key === 'ArrowLeft' &&
      onback &&
      event.currentTarget.selectionStart === 0 &&
      event.currentTarget.selectionEnd === 0
    ) {
      event.preventDefault();
      onback();
    }
  }

  // ---- The menus ----

  let menu = $state.raw<Row | 'remotes' | null>(null);
  function oncontextmenucapture(event: MouseEvent) {
    const on = event.target instanceof Element ? event.target : null;
    const key = on?.closest<HTMLElement>('[data-ref-row]')?.dataset.refRow;
    // The menu key asks for the row the keys are at.
    const row = rows.find((r) => r.key === key) ?? (on === list ? rows[at] : undefined);
    if (row && (row.kind === 'pr' || !acts(row)) && row.kind !== 'prsLoading' && row.kind !== 'unborn') {
      menu = row;
      cursor = row.key;
    } else if (on?.closest('[data-ref-group="remote"]')) menu = 'remotes';
    else {
      menu = null;
      event.preventDefault();
      event.stopPropagation();
    }
  }
</script>

<!-- Its rows stand in the popover's padding as a menu's do: the scroller takes that padding into its
     box, its scroll bar at the popover's edge. -->
<div class="flex min-h-0 flex-1 flex-col" data-git-refs>
  <Menu.Scroll>
    {#if repo.refs === null && !repo.refsError}
      <LoadingState />
    {:else if repo.refs === null}
      <div class="px-row-x py-inset">
        <ErrorState
          scale="row"
          text={repo.refsError?.message}
          actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
        />
      </div>
    {:else}
      <ContextMenu.Root>
        <ContextMenu.Trigger>
          {#snippet child({ props })}
            <div
              {...props}
              bind:this={list}
              role="listbox"
              tabindex="0"
              aria-label={t('git.ref.list')}
              aria-activedescendant={idOf(rows[at])}
              data-row-ring
              data-panel-drives
              class="refs flex shrink-0 flex-col rounded-sm py-inset"
              {onkeydown}
              {oncontextmenucapture}
            >
              {#each drawn as { group, count, rows: shown, all } (group.id)}
                {@const counted = figureOf(group)}
                <!-- A group: its heading over its rows, as a menu's words over a group; after the first
                     12 before it, as a menu's groups. -->
                <div
                  role="group"
                  aria-labelledby="{uid}-{group.id}"
                  class="flex flex-col [&+&]:mt-groups"
                  data-ref-group={group.id}
                >
                  <div
                    id="{uid}-{group.id}"
                    class={only !== undefined ? 'sr-only' : cn('flex items-center gap-1.5', LABEL)}
                    data-ref-head={group.id}
                  >
                    <CutText text={t(labels[group.id])} />
                    {#if counted !== null}
                      <span class="shrink-0 tabular-nums" data-ref-count>{counted}</span>
                    {/if}
                  </div>
                  <!-- Its rows 2 apart. -->
                  <div class="grid grid-cols-[minmax(0,1fr)] gap-0.5" data-ref-rows={group.id}>
                    {#each shown as row, i (row.key)}
                      {@const remote = remoteOver(shown, i)}
                      {#if remote !== null}
                        <!-- A remote's name over its branches: what a right click on it opens is the
                             remotes' menu. -->
                        <div
                          class={cn(LABEL, i > 0 && 'mt-groups')}
                          aria-hidden="true"
                          data-ref-remote={remote}
                        >
                          <CutText text={visibleText(remote)} tip />
                        </div>
                      {/if}
                      <RefRow
                        id={idOf(row)}
                        {row}
                        chats={chatsOf(row)}
                        elsewhere={elsewhereOf(row)}
                        focused={focusedOf(row)}
                        out={outOf(row)}
                        bare={only === 'remote'}
                        hit={hitOf(row.label, filter)}
                        selected={repo.ref === row.key}
                        cursor={rows[at]?.key === row.key}
                        merges={repo.prs?.label === 'mergeRequests'}
                        {...switchesOf(row)}
                        onclick={() => press(row)}
                        ondblclick={() => {
                          if (!acts(row)) act(row);
                        }}
                      />
                    {/each}
                    {#if !all}
                      <div class="h-px" aria-hidden="true" {@attach nearEnd(group.id, count)}></div>
                    {:else if group.id === 'tags' && repo.refs?.tagsMore}
                      <div class="flex min-h-row items-center px-row-x text-label text-muted">
                        {t('git.ref.onlyTags')}
                      </div>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {/snippet}
        </ContextMenu.Trigger>
        <ContextMenu.Content label={menu === null || menu === 'remotes' ? undefined : menu.label} long>
          {#if menu === 'remotes'}
            <RemoteMenu {repo} />
          {:else if menu}
            <RefMenu {projectId} {repo} row={menu} />
          {/if}
        </ContextMenu.Content>
      </ContextMenu.Root>
      <!-- Under the list box, which holds options only: nothing matches, and the commits searched for
           it, a row of the list's look. -->
      {#if groups.length === 0}
        <p class={cn('flex items-center text-base text-muted', ROW)} role="status">
          {t('git.ref.nothing')}
        </p>
        {#if filter.trim() !== ''}
          <Pressable
            class={cn('flex w-full items-center text-left text-base hover:bg-hover', ROW, 'row-press')}
            onclick={searchCommits}
            data-find-search-commits
          >
            <Search size={16} class="shrink-0 text-faint" />
            <span class="flex min-w-0 flex-1 gap-1">
              <CutText text={t('git.find.searchCommits')} />
              <CutText
                text={t('git.find.searchCommitsFor', { text: visibleText(filter.trim()) })}
                tip
                class="min-w-0 text-muted"
              />
            </span>
          </Pressable>
        {/if}
      {/if}
    {/if}
  </Menu.Scroll>
</div>
