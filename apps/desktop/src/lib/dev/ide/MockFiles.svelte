<script lang="ts">
  // DEV ONLY (W3-13 phase A2). The context panel's Files view (project scope; W3-14 builds the
  // real one): a root row (the project's folder, or the chat's worktree when the chat runs in
  // one), a lazy tree with "changed by a chat" and git marks, ignored entries dimmed and a
  // nested repository badged. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import FileText from '@lucide/svelte/icons/file-text';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import ListCollapse from '@lucide/svelte/icons/list-collapse';
  import { cn } from '$lib/utils';
  import { TREE } from './fixtures';
</script>

<div class="flex min-h-0 flex-1 flex-col">
  <div class="flex h-8 shrink-0 items-center gap-1 pr-2 pl-3 text-[12px]">
    <span class="flex min-w-0 items-center gap-1 text-muted-foreground" title="Root: the project's folder">
      <span class="truncate">C:\src\dardanus</span>
      <ChevronDown class="size-3 shrink-0 text-faint" />
    </span>
    <span class="ml-auto flex items-center text-faint">
      <span class="grid size-6 place-items-center" title="New file"><FilePlus class="size-[13px]" /></span>
      <span class="grid size-6 place-items-center" title="New folder">
        <FolderPlus class="size-[13px]" />
      </span>
      <span class="grid size-6 place-items-center" title="Collapse all">
        <ListCollapse class="size-[13px]" />
      </span>
    </span>
  </div>

  <ul class="min-h-0 flex-1 overflow-hidden px-2 pb-3 text-[12.5px]" role="tree">
    {#each TREE as node, i (i)}
      <li
        role="treeitem"
        aria-selected={node.selected ?? false}
        aria-expanded={node.dir ? (node.open ?? false) : undefined}
        class={cn(
          'relative flex h-6 items-center gap-1.5 rounded-md pr-2 text-body',
          node.selected && 'bg-selected text-foreground',
          node.ignored && 'opacity-45',
        )}
        style:padding-left="{8 + node.depth * 14}px"
      >
        {#each Array.from({ length: node.depth }, (_, d) => d) as d (d)}
          <span class="absolute inset-y-0 w-px bg-border" style:left="{15 + d * 14}px" aria-hidden="true"
          ></span>
        {/each}
        {#if node.dir}
          {#if node.open}
            <ChevronDown class="size-3.5 shrink-0 text-faint" />
          {:else}
            <ChevronRight class="size-3.5 shrink-0 text-faint" />
          {/if}
        {:else if node.name.endsWith('.rs')}
          <FileCode class="size-3.5 shrink-0 text-faint" />
        {:else}
          <FileText class="size-3.5 shrink-0 text-faint" />
        {/if}
        <span class={cn('min-w-0 flex-1 truncate', node.agent && 'text-foreground')}>{node.name}</span>
        {#if node.repo}
          <span
            class="flex items-center gap-1 text-[11px] text-faint"
            title="A repository of its own (see Git)"
          >
            <GitBranch class="size-3" />repo
          </span>
        {/if}
        {#if node.agent}
          <span title="Changed by a chat, not reviewed"><Bot class="size-3 text-muted-foreground" /></span>
        {/if}
        {#if node.git}
          <span class="w-3 text-center text-[11px] font-medium text-muted-foreground">{node.git}</span>
        {/if}
      </li>
    {/each}
  </ul>
</div>
