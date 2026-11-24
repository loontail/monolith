<script lang="ts">
  // DEV ONLY (W3-13 phase A). The Git view (W4-04 registers the real one in SIDEBAR_VIEWS):
  // the branch, a commit box, and the changed files with "changed by a chat" marks. A click
  // on a file opens a diff tab beside the chat. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import FileCode from '@lucide/svelte/icons/file-code';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Plus from '@lucide/svelte/icons/plus';
  import AccountMenu from '$lib/components/AccountMenu.svelte';
  import { cn } from '$lib/utils';
  import { GIT_CHANGES } from './fixtures';
</script>

<aside aria-label="Git" class="flex w-[var(--sidebar-w)] shrink-0 flex-col border-r border-border bg-sidebar">
  <header class="flex h-9 shrink-0 items-center gap-1 pr-2 pl-2">
    <div class="flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-foreground">
      <GitBranch class="size-4 shrink-0 text-muted-foreground" />
      <span class="truncate">task/resize-clamp</span>
      <ChevronDown class="size-3.5 shrink-0 text-faint" />
    </div>
  </header>

  <div class="px-3 pt-1">
    <div
      class="h-[64px] rounded-lg border border-border bg-input px-2.5 py-2 text-[12.5px] leading-5 text-faint"
    >
      Commit message
    </div>
    <div
      class="mt-2 flex h-8 items-center justify-center rounded-md bg-primary text-[12.5px] font-medium text-primary-foreground"
    >
      Commit 3 files
    </div>
  </div>

  <section class="mt-4 min-h-0 flex-1 overflow-hidden px-2">
    <h2 class="eyebrow flex h-7 items-center justify-between pr-2 pl-2 text-faint">
      Changes <span class="text-[11px] tracking-normal tabular-nums">3</span>
    </h2>
    <ul class="flex flex-col gap-px text-[12.5px]">
      {#each GIT_CHANGES as change, i (change.name)}
        <li
          class={cn(
            'group flex h-[26px] items-center gap-1.5 rounded-md pr-2 pl-2 text-body',
            i === 0 && 'bg-selected text-foreground',
          )}
          title="{change.dir}/{change.name}"
        >
          <FileCode class="size-3.5 shrink-0 text-faint" />
          <span class="shrink-0">{change.name}</span>
          <span class="min-w-0 flex-1 truncate text-[11.5px] text-faint">{change.dir}</span>
          {#if change.agent}
            <span title="Changed by a chat, not reviewed"><Bot class="size-3 text-muted-foreground" /></span>
          {/if}
          {#if i === 0}
            <span class="grid size-4 place-items-center text-muted-foreground" title="Stage">
              <Plus class="size-3" />
            </span>
          {/if}
          <span class="w-3 text-center text-[11px] font-medium text-muted-foreground">{change.status}</span>
        </li>
      {/each}
    </ul>
    <h2 class="eyebrow mt-3 flex h-7 items-center justify-between pr-2 pl-2 text-faint">
      Staged <span class="text-[11px] tracking-normal tabular-nums">0</span>
    </h2>
  </section>

  <AccountMenu />
</aside>
