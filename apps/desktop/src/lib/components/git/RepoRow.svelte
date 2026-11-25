<script lang="ts">
  // One repository in the panel's Git view (W4-04; ide-layout.md §6.2): its name, where it
  // is and what kind, its branch with ahead/behind from local refs, its change count and
  // "Open in a tab". Expanded: its worktrees (each opens its own tab), the commit box and
  // its changes. With `bare` (the project's only repository) the row's chrome goes.
  import ArrowDown from '@lucide/svelte/icons/arrow-down';
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CornerDownRight from '@lucide/svelte/icons/corner-down-right';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
  import type { Repo } from '$lib/git/compat';
  import { changeCount, type Change } from '$lib/git/model';
  import { openRepo } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import ChangeList from './ChangeList.svelte';
  import CommitBox from './CommitBox.svelte';
  import { kindLabel } from './labels';

  let {
    projectId,
    repo,
    worktrees = [],
    expanded,
    ontoggle,
    marked,
    bare = false,
  }: {
    projectId: string;
    repo: Repo;
    worktrees?: Repo[];
    expanded: boolean;
    ontoggle: () => void;
    marked: (repo: Repo) => ReadonlySet<string>;
    bare?: boolean;
  } = $props();
  const t = i18n.t;

  let status = $derived(repo.status);
  let count = $derived(changeCount(status));
  let kind = $derived(kindLabel(repo, t));

  function open(change: Change, keep: boolean): void {
    void keep;
    openRepo(projectId, repo, {
      kind: 'change',
      group: change.group,
      path: change.path,
      from: change.from,
      untracked: change.untracked,
    });
  }
</script>

{#snippet branch(r: Repo)}
  {#if r.status}
    <span
      class="flex min-w-0 shrink items-center gap-1 text-[11.5px] text-muted-foreground"
      title={r.status.upstream ?? undefined}
    >
      <GitBranch class="size-3 shrink-0" />
      <span class="truncate font-mono">
        {r.status.branch ?? t('git.detached', { id: (r.status.head ?? '').slice(0, 7) })}
      </span>
      {#if r.status.ahead > 0}
        <span
          class="flex shrink-0 items-center text-[var(--syn-title)]"
          title={t('git.ahead', { count: r.status.ahead })}
        >
          <ArrowUp class="size-3" />{r.status.ahead}
        </span>
      {/if}
      {#if r.status.behind > 0}
        <span class="flex shrink-0 items-center" title={t('git.behind', { count: r.status.behind })}>
          <ArrowDown class="size-3" />{r.status.behind}
        </span>
      {/if}
    </span>
  {:else if r.error}
    <span class="truncate text-[11.5px] text-state-error" title={r.errorDetail ?? undefined}>
      {t('git.unreadable')}
    </span>
  {/if}
{/snippet}

<div class="flex flex-col" data-git-repo={repo.name} data-git-repo-kind={repo.kind}>
  {#if !bare}
    <div class="group/repo flex h-7 items-center gap-1 pr-1.5 pl-1.5 hover:bg-hover">
      <button
        type="button"
        class="flex h-full min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
        aria-expanded={expanded}
        onclick={ontoggle}
      >
        {#if expanded}<ChevronDown class="size-3 shrink-0 text-faint" />{:else}<ChevronRight
            class="size-3 shrink-0 text-faint"
          />{/if}
        <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" />
        <span class="shrink-0 truncate text-[12.5px] font-medium text-foreground">{repo.name}</span>
        {#if repo.rel || kind}
          <span class="min-w-0 truncate text-[11px] text-faint" title={repo.path}>
            {[repo.rel, kind].filter(Boolean).join(' · ')}
          </span>
        {/if}
      </button>
      {@render branch(repo)}
      {#if count > 0}
        <span
          class="min-w-5 shrink-0 rounded-full bg-hover px-1.5 text-center text-[11px] text-muted-foreground tabular-nums"
          title={t('git.changes.count', { count })}
        >
          {count}
        </span>
      {/if}
      <button
        type="button"
        class="grid size-6 shrink-0 place-items-center rounded-[4px] text-faint hover:bg-hover hover:text-foreground"
        aria-label={t('git.openTab', { name: repo.name })}
        title={t('git.openTab', { name: repo.name })}
        onclick={() => openRepo(projectId, repo)}
        data-git-open-tab
      >
        <SquareArrowOutUpRight class="size-3" />
      </button>
    </div>
  {:else}
    <div class="flex h-7 items-center gap-1.5 pr-1.5 pl-2.5">
      {@render branch(repo)}
      <span class="flex-1"></span>
      <button
        type="button"
        class="flex h-6 shrink-0 items-center gap-1 rounded-[4px] px-1.5 text-[11.5px] text-muted-foreground hover:bg-hover hover:text-foreground"
        onclick={() => openRepo(projectId, repo)}
        data-git-open-tab
      >
        <SquareArrowOutUpRight class="size-3" />{t('git.history')}
      </button>
    </div>
  {/if}

  {#if expanded || bare}
    {#each worktrees as wt (wt.id)}
      <button
        type="button"
        class="flex h-6 w-full min-w-0 items-center gap-1.5 pr-2 text-left text-[12px] hover:bg-hover"
        style:padding-left={bare ? '10px' : '22px'}
        title={wt.path}
        onclick={() => openRepo(projectId, wt)}
        data-git-worktree={wt.name}
      >
        <CornerDownRight class="size-3 shrink-0 text-faint" />
        <GitBranch class="size-3 shrink-0 text-faint" />
        <span class="shrink-0 truncate font-mono text-[11.5px] text-body">
          {wt.status?.branch ?? wt.name}
        </span>
        <span class="min-w-0 flex-1 truncate text-[11px] text-faint">
          {wt.worktree?.chats[0]?.title || kindLabel(wt, t)}
        </span>
        {#if changeCount(wt.status) > 0}
          <span class="shrink-0 text-[11px] text-faint tabular-nums">{changeCount(wt.status)}</span>
        {/if}
      </button>
    {/each}
    <div class={cn('py-1.5 pr-2', bare ? 'pl-2.5' : 'pl-[22px]')}>
      <CommitBox {projectId} {repo} />
    </div>
    {#if count === 0}
      <p class={cn('pb-2 text-[11.5px] text-faint', bare ? 'pl-2.5' : 'pl-[22px]')}>{t('git.clean')}</p>
    {:else}
      <div class="pb-1">
        <ChangeList {projectId} {repo} onopen={open} marked={marked(repo)} indent={bare ? 0 : 10} />
      </div>
    {/if}
  {/if}
</div>
