<script lang="ts">
  // The refs of a checkout (docs/design/redesign/git.md 2.5): a filter over tiles of branches, pull requests,
  // worktrees, stashes and tags. A click selects and the graph goes there; a double click or Enter does
  // what the row is for.
  import { tick } from 'svelte';
  import { ContextMenu, ErrorState, LoadingState, SearchField, type IconComponent } from '$lib/components/ui';
  import { Archive, Branch, Cloud, Folder, GitPullRequest, Tag } from '$lib/components/ui/icons';
  import { gitDialogs } from '$lib/git';
  import { gitProfiles } from '$lib/git-profiles';
  import { openPr, openWorktree } from '$lib/git/open';
  import { commitOf, refGroups, type GroupId, type RefRow as Row } from '$lib/git/refs';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import RefMenu from './RefMenu.svelte';
  import RefRow from './RefRow.svelte';
  import RemoteMenu from './RemoteMenu.svelte';

  let { projectId, repo }: { projectId: string; repo: RepoState } = $props();
  const t = i18n.t;
  const uid = $props.id();

  let filter = $state('');
  let open = $state.raw<ReadonlySet<GroupId>>(new Set());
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
  let groups = $derived(repo.refs ? refGroups(repo.refs, prs, filter, open, unborn) : []);
  let rows = $derived(groups.flatMap((g) => g.rows));
  let at = $derived(rows.findIndex((r) => r.key === (cursor ?? repo.ref)));
  const idOf = (row: Row | undefined) => (row ? `${uid}-${rows.indexOf(row)}` : undefined);

  const ICONS: Readonly<Record<GroupId, IconComponent>> = {
    local: Branch,
    remote: Cloud,
    prs: GitPullRequest,
    worktrees: Folder,
    stashes: Archive,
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
  function select(row: Row) {
    cursor = row.key;
    if (row.kind === 'stash') repo.select({ kind: 'stash', oid: row.stash.oid }, row.key);
    else {
      const id = commitOf(row);
      if (id !== null) repo.show(id, row.key);
    }
    if (repo.centre) repo.centre = null;
  }

  /** Rows that do something at once, instead of being selected. */
  const acts = (row: Row) => ['pr', 'addRemote', 'prsFailed', 'prsSignIn', 'more'].includes(row.kind);

  function press(row: Row) {
    list?.focus({ preventScroll: true });
    if (row.kind === 'prsLoading') return;
    if (!acts(row)) return select(row);
    cursor = row.key;
    if (row.kind === 'pr') openPr(projectId, repo.detail?.remotes ?? [], row.pr);
    else if (row.kind === 'addRemote') gitDialogs.open({ kind: 'addRemote', repo });
    else if (row.kind === 'prsFailed') void repo.refresh(true);
    else if (row.kind === 'prsSignIn') signIn(row.scope);
    else if (row.kind === 'more') open = new Set([...open, row.group]);
  }

  /**
   * Connect a host for the repository's profile, at the remote the requests come from (git-profiles.md
   * 2.2); a sign-in that may not list them starts on an access token.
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
    switch (row.kind) {
      case 'local':
        if (row.branch.current) return;
        if (row.branch.worktree !== null) {
          const elsewhere = repo.refs?.worktrees.find((w) => w.branch === row.branch.name);
          if (elsewhere) openWorktree(projectId, elsewhere);
        } else repo.switchTo({ kind: 'local', name: row.branch.name });
        break;
      case 'remote':
        repo.switchTo({ kind: 'remote', remote: row.remote, name: row.branch.name });
        break;
      case 'worktree':
        openWorktree(projectId, row.worktree);
        break;
      default:
        press(row);
    }
  }

  function remove(row: Row) {
    // The core asks before a branch goes (2.9 Delete branch).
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

  function onfilterkey(event: KeyboardEvent & { currentTarget: HTMLInputElement }) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      // Cleared, the next Esc goes back to the list, on the row it was at.
      if (filter !== '') filter = '';
      else if (list) list.focus();
      else event.currentTarget.blur();
    } else if (event.key === 'ArrowDown' && rows.length > 0) {
      event.preventDefault();
      list?.focus();
      void go(0);
    } else if (event.key === 'Enter' && rows[0]) {
      event.preventDefault();
      press(rows[0]);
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

<div
  class="flex w-[228px] shrink-0 flex-col overflow-y-auto border-r border-line p-2.5 @max-[1100px]/content:w-[200px] @max-[860px]/content:hidden"
  data-measure="git-refs"
  data-git-refs
>
  <SearchField
    bind:ref={field}
    bind:value={filter}
    placeholder={t('git.ref.filter')}
    class="shrink-0"
    onkeydown={onfilterkey}
  />
  {#if repo.refs === null}
    <div class="pt-3">
      {#if repo.refsError}
        <ErrorState
          scale="row"
          text={repo.refsError.message}
          actions={[{ label: t('git.tryAgain'), onclick: () => void repo.refresh() }]}
        />
      {:else}
        <LoadingState scale="row" />
      {/if}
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
            class="refs shrink-0 rounded-sm focus-inset"
            {onkeydown}
            {oncontextmenucapture}
          >
            {#each groups as group (group.id)}
              {@const Icon = ICONS[group.id]}
              <div role="group" aria-labelledby="{uid}-{group.id}" data-ref-group={group.id}>
                <div
                  id="{uid}-{group.id}"
                  class="flex items-center gap-2 px-1 pt-3 pb-1.5 text-row font-semibold"
                >
                  <Icon size={14} class="shrink-0" />
                  <span class="min-w-0 truncate">{t(labels[group.id])}</span>
                </div>
                <div
                  class="grid grid-cols-[minmax(0,1fr)] gap-px rounded-md border border-line surface-card p-1"
                >
                  {#each group.rows as row (row.key)}
                    <RefRow
                      id={idOf(row)}
                      {row}
                      selected={repo.ref === row.key}
                      cursor={rows[at]?.key === row.key}
                      merges={repo.prs?.label === 'mergeRequests'}
                      onclick={() => press(row)}
                      ondblclick={() => {
                        if (!acts(row)) act(row);
                      }}
                    />
                  {/each}
                  {#if group.id === 'tags' && repo.refs?.tagsMore && open.has('tags')}
                    <div class="px-2.5 py-1 text-label text-faint">{t('git.ref.onlyTags')}</div>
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
      <p class="px-1 pt-3 text-row text-faint" role="status">{t('git.ref.nothing')}</p>
    {/if}
  {/if}
</div>
