<script lang="ts">
  // A repository's full Git view as a centre tab (W4-04; ide-layout.md §6.3; the user's
  // request of 2026-11-24 for the history "as in GitKraken", in function only, our own
  // design). The toolbar has the repository, its branch switcher, what is ahead and behind
  // its upstream (local refs only), the log filter and its scope. On the left: the commit
  // box, the changes, then branches, remote branches, tags and worktrees. On the right: the
  // commit graph (virtualised rows), and under it the picked commit's details and diffs, or
  // the picked change's diff. Writes are the clicks W4-04 defines: stage, unstage, commit,
  // switch and branch creation. No fetch, pull or push.
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import GitBranchPlus from '@lucide/svelte/icons/git-branch-plus';
  import ListFilter from '@lucide/svelte/icons/list-filter';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import Search from '@lucide/svelte/icons/search';
  import X from '@lucide/svelte/icons/x';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { git } from '$lib/git';
  import { readLog, type GitLog, type GitLogScope, type Repo } from '$lib/git/compat';
  import { layoutGraph, withWorkingRow, WORKING_ID, type GraphItem } from '$lib/git/graph';
  import { filterCommits, refsByCommit, type Change } from '$lib/git/model';
  import { openRepo } from '$lib/git/open';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import IconButton from '../IconButton.svelte';
  import type { TabViewProps } from '../layout/tab-kinds';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';
  import ChangeList from './ChangeList.svelte';
  import CommitBox from './CommitBox.svelte';
  import CommitDetails from './CommitDetails.svelte';
  import CommitGraph from './CommitGraph.svelte';
  import GitDiff from './GitDiff.svelte';
  import NewBranchDialog from './NewBranchDialog.svelte';
  import RefList from './RefList.svelte';

  let { tab, visible }: TabViewProps = $props();
  const t = i18n.t;

  /** Commits one read asks for; "Show more" asks for this many more. */
  const PAGE = 20_000;

  let projectId = $derived(tab.target?.scope.kind === 'project' ? tab.target.scope.id : '');
  let base = $derived(tab.target?.base ?? '');
  $effect(() => {
    if (projectId) void git.ensure(projectId);
  });
  // While the tab shows, the project's folders are watched (status and log stay current).
  $effect(() => {
    if (visible && projectId) return git.attach(projectId);
  });
  let projectState = $derived(projectId ? git.state(projectId) : undefined);
  let repo = $derived(projectId ? git.repo(projectId, base) : null);
  let refused = $derived(projectId && !repo ? git.refusal(projectId, base) : null);
  let status = $derived(repo?.status ?? null);

  // ---- The log ----
  let scope = $state<GitLogScope>('all');
  let max = $state(PAGE);
  let log = $state<GitLog | null>(null);
  let logError = $state<string | null>(null);
  let loading = $state(false);
  let loadMs = $state(0);
  let loadedKey = '';

  $effect(() => {
    if (!visible || !repo) return;
    const key = `${repo.id}|${scope}|${max}|${git.revision(projectId)}`;
    if (key === loadedKey) return;
    loadedKey = key;
    const id = repo.id;
    const asked = { scope, max };
    let done = false;
    loading = true;
    const started = performance.now();
    void readLog(id, asked.scope, asked.max)
      .then((r) => {
        if (loadedKey !== key) return;
        if (r.status === 'ok') {
          log = r.data;
          logError = null;
        } else {
          logError = r.error.message;
          git.staleOn(projectId, r.error.code);
        }
        loadMs = Math.round(performance.now() - started);
      })
      .catch((e: unknown) => {
        if (loadedKey === key) logError = String(e);
      })
      .finally(() => {
        done = true;
        if (loadedKey === key) loading = false;
      });
    return () => {
      // Hidden or changed before the answer: read again next time.
      if (!done) loadedKey = '';
    };
  });

  let refs = $derived(refsByCommit(log?.refs ?? []));
  let dirty = $derived((status?.total ?? 0) > 0);
  let head = $derived(log?.head ?? null);
  // How long the last layout took (the perf check reads it from the tab's data attribute).
  const timing = { layout: 0 };
  let layoutMs = $state(0);
  let graph = $derived.by(() => {
    const started = performance.now();
    const out = layoutGraph(withWorkingRow(log?.commits ?? [], head, dirty));
    timing.layout = Math.round(performance.now() - started);
    return out;
  });
  $effect(() => {
    void graph;
    layoutMs = timing.layout;
  });

  let filter = $state('');
  let matches = $derived(filter.trim() && log ? filterCommits(log.commits, refs, filter) : null);
  let items = $derived.by((): GraphItem[] => {
    const commits = log?.commits ?? [];
    const offset = graph.rows.length - commits.length;
    const at = (i: number): GraphItem => {
      const c = commits[i] as GitLog['commits'][number];
      return { id: c.id, commit: c, row: graph.rows[i + offset] as GraphItem['row'] };
    };
    if (matches) return matches.map(at);
    const out: GraphItem[] = [];
    if (offset === 1 && graph.rows[0]) out.push({ id: WORKING_ID, commit: null, row: graph.rows[0] });
    for (let i = 0; i < commits.length; i++) out.push(at(i));
    return out;
  });

  // ---- Selection ----
  let selected = $state<string | null>(null);
  let change = $state<Pick<Change, 'group' | 'path' | 'from' | 'untracked'> | null>(null);
  let reveal = $state<{ index: number } | null>(null);
  let share = $state(0.45);

  function select(id: string): void {
    selected = id;
  }

  function show(commit: string): void {
    const index = items.findIndex((i) => i.id === commit);
    if (index < 0) return;
    selected = commit;
    reveal = { index };
  }

  function openChange(c: Change): void {
    change = { group: c.group, path: c.path, from: c.from, untracked: c.untracked };
    selected = WORKING_ID;
  }

  // A change or commit the panel asked this tab to show.
  $effect(() => {
    if (!repo) return;
    const f = git.focus[repo.id];
    if (!f) return;
    git.focus[repo.id] = null;
    if (f.kind === 'change') {
      change = { group: f.group, path: f.path, from: f.from, untracked: f.untracked };
      selected = WORKING_ID;
    } else show(f.id);
  });

  let changeSource = $derived.by(() => {
    if (!change) return null;
    if (change.untracked) return { kind: 'untracked' as const, path: change.path };
    if (change.group === 'conflict') return { kind: 'conflict' as const, path: change.path };
    if (change.group === 'staged') return { kind: 'staged' as const, path: change.path, from: change.from };
    return { kind: 'unstaged' as const, path: change.path, from: change.from };
  });

  // ---- Branches ----
  let locals = $derived((log?.refs ?? []).filter((r) => r.kind === 'branch'));
  let worktrees = $derived.by((): Repo[] => {
    const all = git.list(projectId)?.repos ?? [];
    if (!repo) return [];
    if (repo.kind === 'worktree' && repo.parent)
      return all.filter((r) => r.id !== repo?.id && (r.id === repo?.parent || r.parent === repo?.parent));
    return all.filter((r) => r.parent === repo?.id);
  });
  let confirmSwitch = $state<string | null>(null);
  let branchFrom = $state<{ id: string; label: string } | null>(null);
  let busy = $derived(repo ? git.busy[repo.id] === true : false);

  function requestSwitch(branch: string): void {
    if (!repo) return;
    if (dirty) confirmSwitch = branch;
    else void git.switchTo(projectId, repo, branch);
  }

  const scopes: { id: GitLogScope; label: MessageKey }[] = [
    { id: 'all', label: 'git.scope.all' },
    { id: 'local', label: 'git.scope.local' },
    { id: 'head', label: 'git.scope.head' },
  ];

  // The divider between the graph and the details.
  let body: HTMLElement | undefined = $state();
  let dragging = false;
  function onDividerMove(event: PointerEvent): void {
    if (!dragging || !body) return;
    const box = body.getBoundingClientRect();
    share = Math.min(0.8, Math.max(0.2, 1 - (event.clientY - box.top) / Math.max(1, box.height)));
  }
</script>

<div
  class="flex h-full min-h-0 flex-col bg-background"
  data-git-tab={repo?.name ?? ''}
  data-git-log-ms={loadMs}
  data-git-layout-ms={layoutMs}
>
  {#if !repo}
    <div class="grid h-full place-items-center text-[13px] text-faint">
      {#if projectState?.loading || !projectState?.list}
        <span class="flex items-center gap-2">
          <LoaderCircle class="size-4 animate-spin" />{t('git.tab.loading')}
        </span>
      {:else if refused}
        <div class="w-full max-w-[560px] min-w-0">
          <RefusedFolder reason={refused.reason} repository={refused.repository ? base : undefined} />
        </div>
      {:else}
        {t('git.tab.gone', { path: base })}
      {/if}
    </div>
  {:else}
    <!-- The toolbar. -->
    <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border pr-2 pl-3 text-[12px]">
      <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" />
      <span class="shrink-0 font-medium text-foreground">{repo.name}</span>
      <span class="min-w-0 shrink truncate text-[11.5px] text-faint" title={repo.path}>{repo.path}</span>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <button
              {...props}
              type="button"
              class="flex h-6 max-w-[220px] shrink-0 items-center gap-1 rounded-md px-1.5 text-muted-foreground hover:bg-hover hover:text-foreground"
              aria-label={t('git.tab.branchMenu')}
              data-git-branch-menu
            >
              <GitBranch class="size-3 shrink-0" />
              <span class="truncate font-mono text-[11.5px]">
                {status?.branch ?? t('git.detached', { id: (status?.head ?? '').slice(0, 7) })}
              </span>
              <ChevronDown class="size-3 shrink-0" />
            </button>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="start" class="max-h-[60vh] w-64 overflow-y-auto">
          {#each locals.filter((r) => !r.head) as r (r.name)}
            <DropdownMenu.Item disabled={busy || !!r.worktree} onSelect={() => requestSwitch(r.short)}>
              <GitBranch class="size-3.5" /><span class="truncate font-mono text-[12px]">{r.short}</span>
            </DropdownMenu.Item>
          {/each}
          {#if locals.length > 1}<DropdownMenu.Separator />{/if}
          <DropdownMenu.Item
            disabled={!status?.head}
            onSelect={() => (branchFrom = { id: status?.head ?? '', label: status?.branch ?? 'HEAD' })}
          >
            <GitBranchPlus class="size-3.5" />{t('git.tab.newBranch')}
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      {#if status && (status.ahead > 0 || status.behind > 0)}
        <span
          class="flex shrink-0 items-center gap-1.5 text-[11.5px] text-muted-foreground"
          title={status.upstream ?? ''}
        >
          {#if status.ahead > 0}<span class="flex items-center text-[var(--syn-title)]">
              <ArrowUp class="size-3" />{t('git.tab.toPush', { count: status.ahead })}
            </span>{/if}
          {#if status.behind > 0}<span class="flex items-center">
              <ArrowDown class="size-3" />{status.behind}
            </span>{/if}
        </span>
      {/if}
      <span class="flex-1"></span>
      <label
        class="flex h-6 w-56 min-w-[120px] shrink items-center gap-1.5 rounded-md border border-border bg-input px-1.5 focus-within:border-border-strong"
      >
        <Search class="size-3 shrink-0 text-faint" />
        <input
          class="h-full min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-faint focus:outline-none"
          placeholder={t('git.tab.filter')}
          aria-label={t('git.tab.filter')}
          bind:value={filter}
          onkeydown={(e) => {
            if (e.key === 'Escape' && filter) {
              e.preventDefault();
              e.stopPropagation();
              filter = '';
            }
          }}
          data-git-filter
        />
        {#if matches}
          <span class="shrink-0 text-[11px] text-faint tabular-nums">{matches.length}</span>
          <button
            type="button"
            class="grid size-4 shrink-0 place-items-center text-faint hover:text-foreground"
            aria-label={t('git.tab.clearFilter')}
            onclick={() => (filter = '')}
          >
            <X class="size-3" />
          </button>
        {/if}
      </label>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} label={t('git.tab.scope')} size="icon-xs"><ListFilter /></IconButton>
          {/snippet}
        </DropdownMenu.Trigger>
        <DropdownMenu.Content align="end" class="w-48">
          {#each scopes as s (s.id)}
            <DropdownMenu.CheckboxItem checked={scope === s.id} onCheckedChange={() => (scope = s.id)}>
              {t(s.label)}
            </DropdownMenu.CheckboxItem>
          {/each}
        </DropdownMenu.Content>
      </DropdownMenu.Root>
      <IconButton
        label={t('git.panel.refresh')}
        size="icon-xs"
        disabled={projectState?.loading || loading}
        onclick={() => void git.refresh(projectId)}
      >
        {#if loading || projectState?.loading}<LoaderCircle class="animate-spin" />{:else}<RefreshCw />{/if}
      </IconButton>
    </div>

    <div class="flex min-h-0 flex-1">
      <!-- The left column: commit, changes, refs. -->
      <div class="flex w-[264px] shrink-0 flex-col overflow-y-auto border-r border-border" data-git-side>
        <div class="px-2.5 pt-2.5 pb-1.5">
          <CommitBox {projectId} {repo} multiline />
        </div>
        {#if (status?.total ?? 0) === 0}
          <p class="px-2.5 pb-2 text-[11.5px] text-faint">{t('git.clean')}</p>
        {:else}
          <ChangeList
            {projectId}
            {repo}
            onopen={openChange}
            selected={selected === WORKING_ID && change ? `${change.group}:${change.path}` : null}
          />
        {/if}
        <div class="mt-1 border-t border-border pt-1">
          <RefList
            refs={log?.refs ?? []}
            {worktrees}
            {busy}
            onshow={show}
            onswitch={requestSwitch}
            onopen={(w) => openRepo(projectId, w)}
          />
        </div>
      </div>

      <!-- The graph and the details. -->
      <div bind:this={body} class="flex min-w-0 flex-1 flex-col">
        {#if logError}
          <p class="p-3 text-[12px] text-state-error select-text" role="alert">{logError}</p>
        {:else if !log}
          <p class="flex items-center gap-2 p-3 text-[12px] text-faint">
            <LoaderCircle class="size-3.5 animate-spin" />{t('git.tab.loadingLog')}
          </p>
        {:else if items.length === 0}
          <p class="p-3 text-[12px] text-faint">
            {matches ? t('git.tab.noMatches') : t('git.tab.noCommits')}
          </p>
        {:else}
          <CommitGraph
            {items}
            lanes={graph.width}
            lines={!matches}
            {refs}
            {head}
            {selected}
            onselect={select}
            {reveal}
            working={t('git.tab.working', { count: status?.total ?? 0 })}
          />
          {#if log.more && !matches}
            <div
              class="flex h-7 shrink-0 items-center gap-2 border-t border-border px-3 text-[11.5px] text-faint"
            >
              {t('git.tab.showing', { count: log.commits.length })}
              <button
                type="button"
                class="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                onclick={() => (max += PAGE)}
              >
                {t('git.tab.more', { count: PAGE })}
              </button>
            </div>
          {/if}
        {/if}
        {#if selected}
          <button
            type="button"
            aria-label={t('git.tab.divider')}
            class="relative z-10 -my-[3px] h-[6px] shrink-0 cursor-row-resize outline-none hover:bg-ring/40 focus-visible:bg-ring/60"
            onpointerdown={(e) => {
              e.preventDefault();
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              dragging = true;
            }}
            onpointermove={onDividerMove}
            onpointerup={() => (dragging = false)}
            onpointercancel={() => (dragging = false)}
          ></button>
          <div
            class="relative flex min-h-0 shrink-0 flex-col border-t border-border"
            style:height="{share * 100}%"
          >
            <button
              type="button"
              class="absolute top-1 right-1.5 z-10 grid size-5 place-items-center rounded-[4px] text-faint hover:bg-hover hover:text-foreground"
              aria-label={t('git.tab.closeDetails')}
              onclick={() => (selected = null)}
            >
              <X class="size-3" />
            </button>
            {#if selected === WORKING_ID}
              <GitDiff
                repoId={repo.id}
                source={changeSource}
                title={change?.path ?? t('git.tab.working', { count: status?.total ?? 0 })}
              />
            {:else}
              <CommitDetails
                {repo}
                commitId={selected}
                onselect={show}
                onbranch={(start) => (branchFrom = { id: start, label: start.slice(0, 7) })}
              />
            {/if}
          </div>
        {/if}
      </div>
    </div>

    <NewBranchDialog {projectId} {repo} start={branchFrom} onclose={() => (branchFrom = null)} />
    <AlertDialog.Root
      open={confirmSwitch !== null}
      onOpenChange={(open) => {
        if (!open) confirmSwitch = null;
      }}
    >
      <AlertDialog.Content class="sm:max-w-[420px]" data-git-switch-confirm>
        <AlertDialog.Title class="text-[14px]">
          {t('git.switch.title', { branch: confirmSwitch ?? '' })}
        </AlertDialog.Title>
        <AlertDialog.Description class="text-[12.5px]">
          {t('git.switch.dirty', { count: status?.total ?? 0 })}
        </AlertDialog.Description>
        <div class="flex justify-end gap-2">
          <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
          <Button
            onclick={() => {
              const branch = confirmSwitch;
              confirmSwitch = null;
              if (branch && repo) void git.switchTo(projectId, repo, branch);
            }}
          >
            {t('git.switch.confirm')}
          </Button>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Root>
  {/if}
</div>
