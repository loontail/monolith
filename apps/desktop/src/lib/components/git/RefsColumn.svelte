<script lang="ts">
  // The refs of a checkout: a filter over groups of branches, pull requests, worktrees, stashes and
  // tags, each under its heading. An island card of its own, as the Files panel: its filter a glass
  // head over the groups that scroll under it, opaque at rest and frost once they have scrolled. A
  // click selects, the graph goes there and the right column shows it (the arrows only select); a
  // double click or Enter does what the row is for. A group
  // is so high at most and scrolls on its own; it draws its first rows, and more as its end comes into
  // sight or the keys go there. A filter no name matches offers to search the commits for it (Find).
  import { tick } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import {
    Bar,
    ContextMenu,
    CutText,
    ErrorState,
    type IconComponent,
    LoadingState,
    Pressable,
    scrollEdge,
    scrollFade,
    SearchField,
  } from '$lib/components/ui';
  import { Branch, Cloud, FolderGit2, GitPullRequest, Search, Stash, Tag } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitDialogs } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import { openPr, openRef } from '$lib/git/open';
  import { chatsIn, commitOf, refGroups, type GroupId, type RefRow as Row } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusKeyOf } from '$lib/git/solo';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { keysMoveFocus } from '$lib/keys/modality';
  import { app, layout } from '$lib/stores';
  import RefMenu from './RefMenu.svelte';
  import RefRow from './RefRow.svelte';
  import RefsCreate from './RefsCreate.svelte';
  import RemoteMenu from './RemoteMenu.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;
  const uid = $props.id();

  let filter = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let list = $state<HTMLElement>();
  /** The row the keys are at. */
  let cursor = $state<string | null>(null);

  let prs = $derived({
    list: repo.prs,
    loading: repo.prsLoading,
    connected: repo.detail?.remotes.some((r) => r.hostId !== null) ?? false,
  });
  let unborn = $derived(repo.head?.kind === 'unborn' ? repo.head.branch : null);
  let groups = $derived(repo.refs ? refGroups(repo.refs, prs, filter, unborn) : []);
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
        { root: el.parentElement, rootMargin: `0px 0px ${NEAR}px 0px` },
      );
      seen.observe(el);
      return () => seen.disconnect();
    };

  /** Rows that say how a group stands, not what it holds. */
  const STATES: ReadonlySet<Row['kind']> = new Set(['addRemote', 'prsLoading', 'prsFailed', 'prsSignIn']);
  /**
   * How many a group holds, beside its name ("401+" where Git lists no more tags); none where it
   * holds only a row that says how it stands (Add a remote, the pull requests loading or not read).
   */
  function figureOf(group: { id: GroupId; rows: readonly Row[] }): string | null {
    const n = group.rows.filter((r) => !STATES.has(r.kind)).length;
    if (n === 0) return null;
    return group.id === 'tags' && repo.refs?.tagsMore ? t('git.ref.countMore', { n }) : String(n);
  }

  const ICONS: Readonly<Record<GroupId, IconComponent>> = {
    local: Branch,
    remote: Cloud,
    prs: GitPullRequest,
    worktrees: FolderGit2,
    stashes: Stash,
    tags: Tag,
  };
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

  /** Rows that do something at once, instead of being selected. */
  const acts = (row: Row) => ['pr', 'addRemote', 'prsFailed', 'prsSignIn'].includes(row.kind);

  function press(row: Row) {
    list?.focus({ preventScroll: true });
    if (row.kind === 'prsLoading') return;
    if (!acts(row)) return select(row, true);
    cursor = row.key;
    if (row.kind === 'pr') openPr(projectId, repo.detail?.remotes ?? [], row.pr);
    else if (row.kind === 'addRemote') gitDialogs.open({ kind: 'addRemote', repo });
    else if (row.kind === 'prsFailed') void repo.refresh(true);
    else if (row.kind === 'prsSignIn') signIn(row.scope);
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
    if (row.kind === 'local' || row.kind === 'remote' || row.kind === 'worktree')
      openRef(projectId, repo, row);
    else press(row);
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
  }

  function onfilterkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Cleared, the next Esc goes back to the list, on the row it was at. These keys move the focus
      // out of a field: its ring shows where it went, after a click into the field too.
      if (filter !== '') filter = '';
      else if (list) {
        keysMoveFocus();
        list.focus();
      } else event.currentTarget.blur();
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

<!-- An island, a pane: its filter is its glass head, over the groups that scroll under it. -->
<div
  class="relative flex min-h-0 w-(--git-refs,228px) shrink-0 flex-col overflow-hidden surface-sheet @max-[528px]/git:hidden"
  data-measure="git-refs"
  data-git-refs
  data-island
  data-pane
>
  <Bar inset="browser" gap={8} over data-measure="git-refs-head">
    <SearchField
      bind:ref={field}
      bind:value={filter}
      placeholder={t('git.ref.filter')}
      size="head"
      lead={14}
      inset={10}
      class="min-w-0 flex-1"
      onkeydown={onfilterkey}
    />
    <RefsCreate {projectId} {repo} />
  </Bar>
  <!-- Its groups are sections on its ground, 6 px from its sides and under its head, a line between
       two (theme.css), the last 6 over its foot. The list's ring, while no row has it, is round in the
       island's corners: its 14 less those 6 (`nested-1.5`). -->
  <div
    class="flex min-h-0 flex-1 scroll-pt-[calc(var(--head-room)+6px)] flex-col overflow-y-auto px-1.5 pt-[calc(var(--head-room)+6px)] pb-1.5"
    data-git-refs-scroll
    {@attach scrollEdge}
  >
    {#if repo.refs === null && !repo.refsError}
      <LoadingState />
    {:else if repo.refs === null}
      <div class="mx-2.5 pt-1.5">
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
              class="refs flex shrink-0 flex-col gap-2 rounded-nested nested-1.5"
              {onkeydown}
              {oncontextmenucapture}
            >
              {#each drawn as { group, count, rows: shown, all } (group.id)}
                {@const Icon = ICONS[group.id]}
                {@const counted = figureOf(group)}
                <!-- A section: its head over its rows, 30 high, its icon over the rows' words, 16 px in
                     from the island, its name 8 after it, how many 8 after that. -->
                <div
                  role="group"
                  aria-labelledby="{uid}-{group.id}"
                  class="group-section"
                  data-group-section
                  data-ref-group={group.id}
                >
                  <div
                    id="{uid}-{group.id}"
                    class="flex h-[30px] items-center gap-2 px-2 text-row leading-5 font-semibold"
                  >
                    <Icon size={14} class="shrink-0" />
                    <CutText text={t(labels[group.id])} />
                    {#if counted !== null}
                      <span class="shrink-0 text-label font-normal text-muted tabular-nums" data-ref-count>
                        {counted}
                      </span>
                    {/if}
                  </div>
                  <!-- Its rows 2 px under its head, 2 apart; a long one shows eight and half of the
                       ninth and scrolls on its own, fading out where it has more, short of the line
                       under it. -->
                  <div
                    class="mt-0.5 grid max-h-[271px] grid-cols-[minmax(0,1fr)] gap-0.5 overflow-y-auto"
                    data-ref-rows={group.id}
                    {@attach scrollFade}
                  >
                    {#each shown as row (row.key)}
                      <RefRow
                        id={idOf(row)}
                        {row}
                        chats={chatsOf(row)}
                        elsewhere={elsewhereOf(row)}
                        focused={focusedOf(row)}
                        selected={repo.ref === row.key}
                        cursor={rows[at]?.key === row.key}
                        merges={repo.prs?.label === 'mergeRequests'}
                        onclick={() => press(row)}
                        ondblclick={() => {
                          if (!acts(row)) act(row);
                        }}
                      />
                    {/each}
                    {#if !all}
                      <div class="h-px" aria-hidden="true" {@attach nearEnd(group.id, count)}></div>
                    {:else if group.id === 'tags' && repo.refs?.tagsMore}
                      <div class="flex h-[30px] items-center pl-2 text-label text-faint">
                        {t('git.ref.onlyTags')}
                      </div>
                    {/if}
                  </div>
                </div>
              {/each}
            </div>
          {/snippet}
        </ContextMenu.Trigger>
        <ContextMenu.Content label={menu === null || menu === 'remotes' ? undefined : menu.label}>
          {#if menu === 'remotes'}
            <RemoteMenu {repo} />
          {:else if menu}
            <RefMenu {projectId} {repo} row={menu} />
          {/if}
        </ContextMenu.Content>
      </ContextMenu.Root>
      <!-- Under the list box, which holds options only. -->
      {#if groups.length === 0}
        <p class="mx-2.5 pt-1.5 text-row text-faint" role="status">{t('git.ref.nothing')}</p>
        {#if filter.trim() !== ''}
          <div class="mt-2">
            <Pressable
              class="flex w-full items-center gap-2 rounded-sm px-2.5 py-1 text-left text-row over:bg-hover"
              onclick={searchCommits}
              data-find-search-commits
            >
              <Search size={14} class="shrink-0 text-muted" />
              <span class="grid min-w-0 flex-1">
                <CutText text={t('git.find.searchCommits')} />
                <CutText
                  text={t('git.find.searchCommitsFor', { text: visibleText(filter.trim()) })}
                  tip
                  class="text-label text-faint"
                />
              </span>
            </Pressable>
          </div>
        {/if}
      {/if}
    {/if}
  </div>
</div>
