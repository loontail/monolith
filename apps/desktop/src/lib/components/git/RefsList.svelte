<script lang="ts" module>
  import { Branch, Cloud, FolderGit2, GitPullRequest, Stash, Tag } from '$lib/components/ui/icons';
  import type { IconComponent } from '$lib/components/ui';
  import type { GroupId } from '$lib/git/refs';

  /** Each group's icon, at its heading and its row of the Filters popover. */
  export const GROUP_ICONS: Readonly<Record<GroupId, IconComponent>> = {
    local: Branch,
    remote: Cloud,
    prs: GitPullRequest,
    worktrees: FolderGit2,
    stashes: Stash,
    tags: Tag,
  };
</script>

<script lang="ts">
  // The refs of a checkout, in the Git head's Filters popover: a filter and its + over groups of
  // branches, pull requests, worktrees, stashes and tags, each under its heading with how many it
  // holds, a menu's line between two, scrolling in the popover (`sections`: one scroller, each group
  // showing its first five rows and Show more while nothing is typed, its heading saying how many of
  // it are in Solo or hidden); or (`only`) one group's rows alone, with no heading. The filter and + may be the popover's own (`head={false}`: typing goes to
  // `typeInto`, and `filter` is bound to it). A click selects, the graph goes there and the right
  // column shows it (the arrows only select), and the popover stays; a double click or Enter does
  // what the row is for, and what goes on elsewhere (a checkout, a page, a dialog, Find) closes it
  // (`ondone`). A branch's row has its Solo and Hide switches; Space and Shift+Space are theirs for
  // the row the keys are at. A group is so high at most and scrolls on its own (but in `sections` and
  // `only`); it draws its first rows, and more as its end comes into sight or the keys go there. A
  // filter no name matches offers to search the commits for it (Find). Esc clears the filter, then
  // closes the popover. ← and → are the popover's (`onback`, `onturn`).
  import { tick, type Snippet } from 'svelte';
  import type { Attachment } from 'svelte/attachments';
  import {
    ContextMenu,
    CutText,
    Divider,
    ErrorState,
    LoadingState,
    Menu,
    Pressable,
    scrollFade,
    SearchField,
  } from '$lib/components/ui';
  import { ChevronDown, EyeOff, Focus, Search } from '$lib/components/ui/icons';
  import { visibleText } from '$lib/cards/visibleText';
  import { gitDialogs } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import { openPr, openRef } from '$lib/git/open';
  import { chatsIn, commitOf, heldOf, refGroups, type RefRow as Row } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { focusedIn, focusKeyOf, hideToggled, soloToggled } from '$lib/git/solo';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { keysMoveFocus } from '$lib/keys/modality';
  import { app, layout } from '$lib/stores';
  import { cn } from '$lib/utils';
  import RefMenu from './RefMenu.svelte';
  import RefRow from './RefRow.svelte';
  import RefsCreate from './RefsCreate.svelte';
  import RemoteMenu from './RemoteMenu.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    /** What a row was for goes on elsewhere (a checkout, a page, a dialog, Find): the popover closes. */
    ondone?: () => void;
    /** That group's rows alone, no heading: they scroll with the popover. */
    only?: GroupId;
    /** Its headings stay at the top of the one scroller while their rows pass under them. */
    sections?: boolean;
    /** The arrow back (←) from the list, or from the start of its filter: where it opened from. */
    onback?: () => void;
    /** ← and → from the list: the group before or after (the popover's tabs). */
    onturn?: (by: -1 | 1) => void;
    /** Its own filter and + over it; without them typing goes to `typeInto`. */
    head?: boolean;
    /** The popover's own filter, where it has no field of its own. */
    typeInto?: HTMLInputElement | null;
    /** What the filter holds. */
    filter?: string;
    /** The list box, for the popover to give it the focus. */
    listbox?: HTMLElement | null;
    /** Between its head and its rows (the popover's tabs). */
    bar?: Snippet;
  }

  let {
    projectId,
    repo,
    ondone,
    only,
    sections = false,
    onback,
    onturn,
    head = true,
    typeInto = null,
    filter = $bindable(''),
    listbox = $bindable(null),
    bar,
  }: Props = $props();
  const t = i18n.t;
  const uid = $props.id();

  let own = $state<HTMLInputElement | null>(null);
  let field = $derived(head ? own : typeInto);
  let list = $state<HTMLElement>();
  $effect(() => {
    listbox = list ?? null;
  });
  /** A group's rows scroll with the popover, not in a box of their own. */
  let whole = $derived(only !== undefined || sections);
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
  /** In `sections`, the rows a group shows before its Show more while nothing is typed. */
  const FEW = 5;
  /** The groups of `sections` whose Show more was pressed, or whose rows the keys went past it in. */
  let unfolded = $state.raw<ReadonlySet<GroupId>>(new Set());
  /** A group of `sections` shows its first rows only. */
  const folded = (id: GroupId) => sections && filter.trim() === '' && !unfolded.has(id);
  const unfold = (id: GroupId) => (unfolded = new Set([...unfolded, id]));
  const countOf = (id: GroupId) =>
    folded(id) ? FEW : asked.filter === filter ? (asked.counts[id] ?? STEP) : STEP;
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
          root: whole ? el.closest('[data-menu-scroll]') : el.parentElement,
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
    // Past a folded group's first rows the keys unfold it: it does not fold again under them.
    const group = groups.find((g) => g.rows.includes(row));
    if (group && folded(group.id) && group.rows.indexOf(row) >= FEW) unfold(group.id);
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
    } else if (event.key === 'ArrowLeft' && onturn) onturn(-1);
    else if (event.key === 'ArrowRight' && onturn) onturn(1);
    else if (event.key === 'ArrowLeft' && onback) onback();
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

  /** The keys of the filter, its own or the popover's (`typeInto`). */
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

<!-- Its filter and + at its top, in the popover's padding; the groups scroll under them, the popover's
     padding taken into the scroller's box, so a line between two runs from its one edge to the other,
     and its rows stand in the popover's padding as a menu's do. -->
<div class="flex min-h-0 flex-1 flex-col" data-git-refs>
  {#if head}
    <div class="mb-1.5 flex shrink-0 items-center gap-1.5" data-git-refs-head>
      <SearchField
        bind:ref={own}
        bind:value={filter}
        placeholder={t('git.ref.filterNames')}
        size="pop"
        lead={14}
        gap={8}
        class="min-w-0 flex-1"
        onkeydown={onfilterkey}
      />
      <RefsCreate {projectId} {repo} />
    </div>
  {/if}
  {@render bar?.()}
  <Menu.Scroll>
    {#if repo.refs === null && !repo.refsError}
      <LoadingState />
    {:else if repo.refs === null}
      <div class="px-2 py-1.5">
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
              class="refs flex shrink-0 flex-col rounded-sm"
              {onkeydown}
              {oncontextmenucapture}
            >
              {#each drawn as { group, count, rows: shown, all }, i (group.id)}
                {@const Icon = GROUP_ICONS[group.id]}
                {@const counted = figureOf(group)}
                <!-- A menu's line: from the popover's one edge to the other (under glass inside its rim). -->
                {#if i > 0}<Divider
                    class="-mx-1.5 my-[5px] w-auto glass:-mx-[3px]"
                    aria-hidden="true"
                    data-ref-line
                  />{/if}
                <!-- A group: its head over its rows, 30 high, its icon over the rows' words, its name 8
                     after it, how many 8 after that. -->
                <div
                  role="group"
                  aria-labelledby="{uid}-{group.id}"
                  class="flex flex-col"
                  data-ref-group={group.id}
                >
                  <div
                    id="{uid}-{group.id}"
                    class={cn(
                      'flex h-[30px] items-center gap-2 px-2 text-row leading-5 font-semibold',
                      only !== undefined && 'sr-only',
                    )}
                    data-ref-head={group.id}
                  >
                    <Icon size={14} class="shrink-0" />
                    <CutText text={t(labels[group.id])} />
                    {#if counted !== null}
                      <span class="shrink-0 text-label font-normal text-muted tabular-nums" data-ref-count>
                        {counted}
                      </span>
                    {/if}
                    {#if sections}
                      {@const marked = focusedIn(group.rows, repo.focus)}
                      {#if marked > 0 && repo.focus}
                        {@const words = t(
                          repo.focus.mode === 'solo' ? 'git.ref.soloIn' : 'git.ref.hiddenIn',
                          {
                            n: marked,
                          },
                        )}
                        <span
                          class="ml-auto flex shrink-0 items-center gap-1 text-label font-normal text-muted"
                          data-ref-group-focus={repo.focus.mode}
                        >
                          {#if repo.focus.mode === 'solo'}<Focus
                              size={12}
                              class="text-accent-text"
                            />{:else}<EyeOff size={12} />{/if}
                          {words}
                        </span>
                      {/if}
                    {/if}
                  </div>
                  <!-- Its rows 2 px under its head, 2 apart; a long one shows eight and half of the
                       ninth and scrolls on its own, fading out where it has more. -->
                  <div
                    class={cn(
                      'grid grid-cols-[minmax(0,1fr)] gap-0.5',
                      !whole && 'mt-0.5 max-h-[271px] overflow-y-auto',
                      sections && 'mt-0.5',
                    )}
                    data-ref-rows={group.id}
                    {@attach !whole && scrollFade}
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
                        {...switchesOf(row)}
                        onclick={() => press(row)}
                        ondblclick={() => {
                          if (!acts(row)) act(row);
                        }}
                      />
                    {/each}
                    {#if !all && folded(group.id)}
                      <!-- The pointer's: the keys walk on past the first rows, which unfolds them. -->
                      <Pressable
                        class="flex h-[30px] items-center gap-2 rounded-sm px-2 text-left text-label text-muted row-press row-hover over:text-fg"
                        tabindex={-1}
                        aria-hidden="true"
                        onpointerdown={(event) => event.preventDefault()}
                        onclick={() => unfold(group.id)}
                        data-ref-more={group.id}
                      >
                        <ChevronDown size={14} class="shrink-0" />
                        {t('git.ref.showMore', { n: group.rows.length - count })}
                      </Pressable>
                    {:else if !all}
                      <div class="h-px" aria-hidden="true" {@attach nearEnd(group.id, count)}></div>
                    {:else if group.id === 'tags' && repo.refs?.tagsMore}
                      <div class="flex h-[30px] items-center pl-2 text-label text-muted">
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
      <!-- Under the list box, which holds options only. -->
      {#if groups.length === 0}
        <p class="px-2 py-1.5 text-row text-muted" role="status">{t('git.ref.nothing')}</p>
        {#if filter.trim() !== ''}
          <Pressable
            class="flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-row over:bg-hover"
            onclick={searchCommits}
            data-find-search-commits
          >
            <Search size={14} class="shrink-0 text-muted" />
            <span class="grid min-w-0 flex-1">
              <CutText text={t('git.find.searchCommits')} />
              <CutText
                text={t('git.find.searchCommitsFor', { text: visibleText(filter.trim()) })}
                tip
                class="text-label text-muted"
              />
            </span>
          </Pressable>
        {/if}
      {/if}
    {/if}
  </Menu.Scroll>
</div>
