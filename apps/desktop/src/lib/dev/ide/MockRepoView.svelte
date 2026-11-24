<script lang="ts">
  // DEV ONLY (W3-13 phase A2). One repository's full git view as a centre tab (W4-04's `repo`
  // tab kind): the repo, its branch and where it lives; on the left its changes and commit
  // box; on the right the log with a two-lane graph, the uncommitted changes first with the
  // chat that made them. Each repo opens in its own tab, so two repos sit in two tabs. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FolderGit2 from '@lucide/svelte/icons/folder-git-2';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Search from '@lucide/svelte/icons/search';
  import { cn } from '$lib/utils';
  import { COMMITS, REPOS } from './fixtures';

  let { repoName, chatTitle }: { repoName: string; chatTitle: string } = $props();
  let repo = $derived(REPOS.find((r) => r.name === repoName) ?? REPOS[0]);
  const LANE = 14;
</script>

{#if repo}
  <div class="flex h-full min-h-0 flex-col bg-background">
    <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-4 text-[12px]">
      <FolderGit2 class="size-3.5 text-muted-foreground" />
      <span class="font-medium text-foreground">{repo.name}</span>
      <span class="text-faint">C:\src\dardanus{repo.path ? `\\${repo.path.replaceAll('/', '\\')}` : ''}</span>
      <span class="ml-2 flex items-center gap-1 text-muted-foreground">
        <GitBranch class="size-3" />{repo.branch}<ChevronDown class="size-3 text-faint" />
      </span>
      {#if repo.ahead}<span class="text-faint">↑{repo.ahead} to push</span>{/if}
      <span
        class="ml-auto flex h-6 w-[min(220px,30%)] items-center gap-1.5 rounded-md bg-hover px-2 text-faint"
      >
        <Search class="size-3" /> Filter commits
      </span>
    </div>

    <div class="flex min-h-0 flex-1">
      <section
        class="flex w-[280px] shrink-0 flex-col border-r border-border text-[12.5px]"
        aria-label="Changes"
      >
        <div class="flex items-center gap-1.5 p-3 pb-2">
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
        <div class="flex h-6 items-center px-4 text-[11.5px] text-faint">
          Changes <span class="ml-1 tabular-nums">{repo.changes.length}</span>
        </div>
        <ul class="px-2">
          {#each repo.changes as change (change.name)}
            <li
              class="flex h-6 items-center gap-1.5 rounded-md px-2 text-body"
              title="{change.dir}/{change.name}"
            >
              <FileCode class="size-3.5 shrink-0 text-faint" />
              <span class="shrink-0">{change.name}</span>
              <span class="min-w-0 flex-1 truncate text-[11.5px] text-faint">{change.dir}</span>
              {#if change.agent}<Bot class="size-3 shrink-0 text-muted-foreground" />{/if}
              <span class="w-3 text-center text-[11px] font-medium text-muted-foreground">
                {change.status}
              </span>
            </li>
          {/each}
        </ul>
        <div class="mt-3 flex h-6 items-center px-4 text-[11.5px] text-faint">Staged 0</div>
      </section>

      <ul class="min-h-0 flex-1 overflow-hidden py-1 text-[12.5px]" aria-label="Log">
        <li class="flex h-8 items-center gap-3 px-4">
          <span class="relative h-full w-10 shrink-0" aria-hidden="true">
            <span class="absolute top-1/2 bottom-0 left-[7px] w-px bg-border-strong"></span>
            <span
              class="absolute top-1/2 left-[3px] size-[9px] -translate-y-1/2 rounded-full border-[1.5px] border-dashed border-muted-foreground bg-background"
            ></span>
          </span>
          <span class="min-w-0 flex-1 truncate text-foreground">
            Uncommitted changes · {repo.changes.length} files
          </span>
          <span class="flex min-w-0 shrink items-center gap-1.5 truncate text-[12px] text-muted-foreground">
            <Bot class="size-3.5 shrink-0" /><span class="truncate">{chatTitle}</span>
          </span>
          <span class="w-16 shrink-0 text-right text-[11.5px] text-faint">now</span>
          <span class="w-14 shrink-0"></span>
        </li>
        {#each COMMITS as commit, i (commit.hash)}
          <li class={cn('flex h-8 items-center gap-3 px-4', i === 0 && 'bg-selected')}>
            <span class="relative h-full w-10 shrink-0" aria-hidden="true">
              <span class="absolute inset-y-0 left-[7px] w-px bg-border-strong"></span>
              {#if i >= 2 && i <= 5}
                <span class="absolute inset-y-0 w-px bg-border-strong" style:left="{7 + LANE}px"></span>
              {/if}
              <span
                class={cn(
                  'absolute top-1/2 size-[9px] -translate-y-1/2 rounded-full',
                  commit.lane === 0 ? 'bg-foreground' : 'bg-muted-foreground',
                )}
                style:left="{3 + commit.lane * LANE}px"
              ></span>
            </span>
            <span class="flex min-w-0 flex-1 items-center gap-2">
              <span class={cn('min-w-0 truncate', commit.merge ? 'text-muted-foreground' : 'text-body')}>
                {commit.subject}
              </span>
              {#each commit.refs ?? [] as ref (ref)}
                <span
                  class="shrink-0 rounded-[5px] px-1.5 py-px text-[11px] leading-4 text-muted-foreground ring-1 ring-border-strong"
                >
                  {ref}
                </span>
              {/each}
            </span>
            <span class="w-16 shrink-0 text-right text-[11.5px] text-faint">{commit.when}</span>
            <span class="w-14 shrink-0 font-mono text-[11px] text-faint">{commit.hash}</span>
          </li>
        {/each}
      </ul>
    </div>
  </div>
{/if}
