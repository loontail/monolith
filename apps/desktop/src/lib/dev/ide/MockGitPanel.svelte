<script lang="ts">
  // DEV ONLY (W3-13 phase A2). The context panel's Git view (project scope; W4-04 builds the
  // real one) for a project folder that holds more than one repository: one row per repo with
  // its branch, ahead/behind (from local refs only, no fetch: C12) and its change count. A
  // repo expands into its worktrees, a commit box and its changes; "open" puts the repo's
  // full view in a centre tab, so two repos can sit in two tabs. With one repo the list
  // collapses to that repo's content. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import CornerDownRight from '@lucide/svelte/icons/corner-down-right';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Plus from '@lucide/svelte/icons/plus';
  import RefreshCw from '@lucide/svelte/icons/refresh-cw';
  import SquareArrowOutUpRight from '@lucide/svelte/icons/square-arrow-out-up-right';
  import { cn } from '$lib/utils';
  import { REPOS } from './fixtures';
</script>

<div class="flex min-h-0 flex-1 flex-col text-[12.5px]">
  <div class="flex h-8 shrink-0 items-center gap-1 pr-2 pl-3 text-[12px] text-muted-foreground">
    <span>{REPOS.length} repositories in C:\src\dardanus</span>
    <span class="ml-auto grid size-6 place-items-center text-faint" title="Look again (local only, no fetch)">
      <RefreshCw class="size-[13px]" />
    </span>
  </div>

  <ul class="min-h-0 flex-1 overflow-hidden px-2 pb-3">
    {#each REPOS as repo (repo.name)}
      <li class="mb-1">
        <div
          class={cn(
            'group flex h-8 items-center gap-1.5 rounded-md pr-1 pl-1.5',
            repo.open ? 'text-foreground' : 'text-body',
          )}
        >
          {#if repo.open}
            <ChevronDown class="size-3.5 shrink-0 text-faint" />
          {:else}
            <ChevronRight class="size-3.5 shrink-0 text-faint" />
          {/if}
          <FolderGit2 class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="shrink-0 font-medium">{repo.name}</span>
          {#if repo.kind !== 'root'}
            <span class="min-w-0 truncate text-[11.5px] text-faint">{repo.path} · {repo.kind}</span>
          {/if}
          <span class="ml-auto flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
            <GitBranch class="size-3" />{repo.branch}
            {#if repo.ahead}<span class="text-faint">↑{repo.ahead}</span>{/if}
            {#if repo.behind}<span class="text-faint">↓{repo.behind}</span>{/if}
          </span>
          <span
            class="ml-1.5 min-w-5 rounded-full bg-hover px-1.5 text-center text-[11px] leading-4 text-muted-foreground tabular-nums"
            title="{repo.changes.length} changed files"
          >
            {repo.changes.length}
          </span>
          <span class="grid size-6 shrink-0 place-items-center text-faint" title="Open in a tab">
            <SquareArrowOutUpRight class="size-[13px]" />
          </span>
        </div>

        {#if repo.open}
          {#each repo.worktrees ?? [] as wt (wt.branch)}
            <div
              class="flex h-7 items-center gap-1.5 pr-2 pl-6 text-[12px] text-muted-foreground"
              title="A Dardanus worktree of {repo.name}"
            >
              <CornerDownRight class="size-3 shrink-0 text-faint" />
              <GitBranch class="size-3 shrink-0" />
              <span class="shrink-0 text-body">{wt.branch}</span>
              {#if wt.chat}
                <span class="min-w-0 truncate text-faint">· {wt.chat}</span>
              {/if}
              <span class="ml-auto shrink-0 text-[11px] text-faint tabular-nums">{wt.changes}</span>
            </div>
          {/each}

          <div class="mt-1.5 flex items-center gap-1.5 pr-1 pl-6">
            <div
              class="flex h-7 min-w-0 flex-1 items-center rounded-md border border-border bg-input px-2 text-[12px] text-faint"
            >
              Commit message
            </div>
            <div
              class="flex h-7 shrink-0 items-center rounded-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground"
            >
              Commit
            </div>
          </div>

          <div class="mt-2 flex h-6 items-center pr-2 pl-6 text-[11.5px] text-faint">
            Changes
            <span class="ml-1 tabular-nums">{repo.changes.length}</span>
            <span class="ml-auto" title="Stage all"><Plus class="size-3" /></span>
          </div>
          {#each repo.changes as change, i (change.name)}
            <div
              class={cn(
                'flex h-6 items-center gap-1.5 rounded-md pr-2 pl-6 text-body',
                i === 0 && 'bg-selected text-foreground',
              )}
              title="{change.dir}/{change.name}"
            >
              <FileCode class="size-3.5 shrink-0 text-faint" />
              <span class="shrink-0">{change.name}</span>
              <span class="min-w-0 flex-1 truncate text-[11.5px] text-faint">{change.dir}</span>
              {#if change.agent}
                <span title="Changed by a chat, not reviewed">
                  <Bot class="size-3 text-muted-foreground" />
                </span>
              {/if}
              <span class="w-3 text-center text-[11px] font-medium text-muted-foreground">
                {change.status}
              </span>
            </div>
          {/each}
        {/if}
      </li>
    {/each}
  </ul>
</div>
