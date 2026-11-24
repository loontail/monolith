<script lang="ts">
  // DEV ONLY (W3-13 phase A). The git log as a centre tab (W4-04's `git` tab kind): the
  // uncommitted changes first (with the chat that made them), then the commits with a
  // two-lane graph, refs, time and hash. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Search from '@lucide/svelte/icons/search';
  import { cn } from '$lib/utils';
  import { COMMITS } from './fixtures';

  let { chatTitle }: { chatTitle: string } = $props();
  const LANE = 14;
</script>

<div class="flex h-full min-h-0 flex-col bg-background">
  <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border px-4 text-[12.5px]">
    <span class="flex h-7 items-center gap-1.5 rounded-md px-2 text-body ring-1 ring-border">
      All branches <ChevronDown class="size-3.5 text-faint" />
    </span>
    <span
      class="flex h-7 w-[min(260px,40%)] items-center gap-2 rounded-md bg-hover px-2.5 text-faint ring-1 ring-border"
    >
      <Search class="size-3.5" /> Filter commits
    </span>
  </div>

  <ul class="min-h-0 flex-1 overflow-hidden py-1.5 text-[13px]">
    <li class="flex h-9 items-center gap-3 px-4">
      <span class="relative h-full w-10 shrink-0" aria-hidden="true">
        <span class="absolute top-1/2 bottom-0 left-[7px] w-px bg-border-strong"></span>
        <span
          class="absolute top-1/2 left-[3px] size-[9px] -translate-y-1/2 rounded-full border-[1.5px] border-dashed border-muted-foreground bg-background"
        ></span>
      </span>
      <span class="min-w-0 flex-1 truncate text-foreground">Uncommitted changes · 3 files</span>
      <span class="flex min-w-0 shrink items-center gap-1.5 truncate text-[12px] text-muted-foreground">
        <Bot class="size-3.5 shrink-0" /><span class="truncate">{chatTitle}</span>
      </span>
      <span class="w-20 shrink-0 text-right text-[12px] text-faint">now</span>
      <span class="w-16 shrink-0"></span>
    </li>
    {#each COMMITS as commit, i (commit.hash)}
      <li class={cn('flex h-9 items-center gap-3 px-4', i === 0 && 'bg-selected')}>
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
        <span class="w-20 shrink-0 text-right text-[12px] text-faint">{commit.when}</span>
        <span class="w-16 shrink-0 font-mono text-[11.5px] text-faint">{commit.hash}</span>
      </li>
    {/each}
  </ul>
</div>
