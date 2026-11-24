<script lang="ts">
  // The context panel's Git view (W4-04; ide-layout.md §6.2): every repository in the
  // project's folder, nested ones, submodules and worktrees included. The repository that
  // holds the chat's folder comes first and open, then those with changes, then the clean
  // ones folded under "N clean". One repository: its content directly. Each opens its full
  // view as a tab. Reads only, refreshed on the folder watcher's changes while this shows
  // and on the refresh button (local only: no fetch).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import { SvelteSet } from 'svelte/reactivity';
  import { git } from '$lib/git';
  import type { Repo } from '$lib/git/api';
  import { orderRepos } from '$lib/git/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, worktrees } from '$lib/stores';
  import { refusals } from '$lib/workspace/refused.svelte';
  import IconButton from '../IconButton.svelte';
  import type { ProjectViewProps } from '../layout/project-views';
  import RefusedFolder from '../workspace/RefusedFolder.svelte';
  import RepoRow from './RepoRow.svelte';

  let { projectId, chat }: ProjectViewProps = $props();
  const t = i18n.t;

  $effect(() => {
    void refusals.check(projectId);
    void git.ensure(projectId);
  });
  // While this shows, the project's folders are watched (one refresh per burst).
  $effect(() => git.attach(projectId));

  let pstate = $derived(git.state(projectId));
  let list = $derived(pstate?.list ?? null);
  // A refused project folder, when there is no repository to list: the reason says why. Git
  // itself still lists a repository there.
  let refused = $derived(refusals.of(projectId) !== null && (list?.repos.length ?? 0) === 0);
  let live = $derived(chat ? sessions.get(chat.session.id) : undefined);
  let chatFolder = $derived(
    chat
      ? (live?.init?.cwd ??
          (chat.session.worktreeId ? worktrees.get(chat.session.worktreeId)?.path : undefined) ??
          chat.projectPath)
      : null,
  );
  let order = $derived(orderRepos(list?.repos ?? [], chatFolder));
  // One repository (its worktrees aside): no list chrome.
  let single = $derived(
    order.open.length + order.clean.length === 1 ? (order.open[0] ?? order.clean[0]) : null,
  );

  const expanded = new SvelteSet<string>();
  const folded = new SvelteSet<string>();
  let showClean = $state(false);
  const isOpen = (id: string) => (id === order.chatRepo ? !folded.has(id) : expanded.has(id));
  function toggle(id: string): void {
    if (id === order.chatRepo) {
      if (folded.has(id)) folded.delete(id);
      else folded.add(id);
    } else if (expanded.has(id)) expanded.delete(id);
    else expanded.add(id);
  }

  /** The files the chat in view changed, relative to `repo` (lowercased). */
  let edited = $derived.by(() => {
    const out: string[] = [];
    for (const tool of live?.timeline.edits ?? []) {
      const path = (tool.input as Record<string, unknown> | null)?.file_path;
      if (typeof path === 'string') out.push(path.replaceAll('\\', '/').toLowerCase());
    }
    return out;
  });
  function marked(repo: Repo): ReadonlySet<string> {
    const base = `${repo.path.replaceAll('\\', '/').toLowerCase()}/`;
    return new Set(edited.filter((p) => p.startsWith(base)).map((p) => p.slice(base.length)));
  }
</script>

<div class="flex min-h-0 flex-1 flex-col" data-git-panel>
  <div class="flex h-7 shrink-0 items-center gap-1 pr-1 pl-2.5 text-[11.5px] text-faint">
    <span class="min-w-0 flex-1 truncate" title={single?.repo.path ?? list?.folder}>
      {#if single}
        <span class="font-medium text-foreground">{single.repo.name}</span>
        <span class="ml-1">{single.repo.path}</span>
      {:else if list}
        {t('git.panel.count', {
          count: order.open.length + order.clean.length + list.more,
          folder: list.folder,
        })}
      {:else if pstate?.error}
        {t('git.panel.failed')}
      {:else}
        {t('git.panel.loading')}
      {/if}
    </span>
    <IconButton
      label={t('git.panel.refresh')}
      size="icon-xs"
      disabled={pstate?.loading}
      onclick={() => {
        void refusals.check(projectId);
        void git.refresh(projectId);
      }}
    >
      {#if pstate?.loading}<LoaderCircle class="animate-spin" />{:else}<RefreshCw />{/if}
    </IconButton>
  </div>
  <div class="min-h-0 flex-1 overflow-y-auto pb-2">
    {#if refused}
      <RefusedFolder {projectId} />
    {:else if pstate?.error}
      <p class="px-2.5 py-1 text-[12px] text-state-error select-text" role="alert">{pstate.error.message}</p>
    {:else if list?.problem}
      <p class="px-2.5 py-1 text-[12px] text-muted-foreground select-text">
        {list.problemDetail ?? list.problem}
      </p>
    {:else if list && list.repos.length === 0}
      <p class="px-2.5 py-1 text-[12px] text-faint">{t('git.panel.none')}</p>
    {:else if single}
      <RepoRow
        {projectId}
        repo={single.repo}
        worktrees={single.worktrees}
        expanded
        ontoggle={() => {}}
        {marked}
        bare
      />
    {:else if list}
      {#each order.open as entry (entry.repo.id)}
        <RepoRow
          {projectId}
          repo={entry.repo}
          worktrees={entry.worktrees}
          expanded={isOpen(entry.repo.id)}
          ontoggle={() => toggle(entry.repo.id)}
          {marked}
        />
      {/each}
      {#if order.clean.length > 0}
        <button
          type="button"
          class="flex h-7 w-full items-center gap-1.5 pl-1.5 text-left text-[11.5px] text-faint hover:bg-hover hover:text-muted-foreground"
          aria-expanded={showClean}
          onclick={() => (showClean = !showClean)}
          data-git-clean
        >
          {#if showClean}<ChevronDown class="size-3" />{:else}<ChevronRight class="size-3" />{/if}
          {t('git.panel.clean', { count: order.clean.length })}
        </button>
        {#if showClean}
          {#each order.clean as entry (entry.repo.id)}
            <RepoRow
              {projectId}
              repo={entry.repo}
              worktrees={entry.worktrees}
              expanded={isOpen(entry.repo.id)}
              ontoggle={() => toggle(entry.repo.id)}
              {marked}
            />
          {/each}
        {/if}
      {/if}
      {#if list.more > 0}
        <p class="px-2.5 py-1 text-[11.5px] text-faint">{t('git.panel.more', { count: list.more })}</p>
      {/if}
    {/if}
  </div>
</div>
