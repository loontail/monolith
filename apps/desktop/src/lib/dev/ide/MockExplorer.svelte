<script lang="ts">
  // DEV ONLY (W3-13 phase A). The Files view (W3-14 registers the real one in SIDEBAR_VIEWS):
  // the root switcher (the chat's folder, the project, its worktrees), a lazy tree with
  // "changed by a chat" and git marks, ignored entries dimmed, and the same account footer as
  // the Chats view. Static.
  import Bot from '@lucide/svelte/icons/bot';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileCode from '@lucide/svelte/icons/file-code';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import FileText from '@lucide/svelte/icons/file-text';
  import Folder from '@lucide/svelte/icons/folder';
  import FolderPlus from '@lucide/svelte/icons/folder-plus';
  import ListCollapse from '@lucide/svelte/icons/list-collapse';
  import AccountMenu from '$lib/components/AccountMenu.svelte';
  import { cn } from '$lib/utils';
  import { TREE } from './fixtures';
</script>

<aside
  aria-label="Files"
  class="flex w-[var(--sidebar-w)] shrink-0 flex-col border-r border-border bg-sidebar"
>
  <header class="flex h-9 shrink-0 items-center gap-1 pr-2 pl-2">
    <div class="flex h-7 min-w-0 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-foreground">
      <Folder class="size-4 shrink-0 text-muted-foreground" />
      <span class="truncate">dardanus</span>
      <ChevronDown class="size-3.5 shrink-0 text-faint" />
    </div>
    <span class="ml-auto flex items-center text-faint">
      <span class="grid size-6 place-items-center" title="New file"><FilePlus class="size-3.5" /></span>
      <span class="grid size-6 place-items-center" title="New folder"><FolderPlus class="size-3.5" /></span>
      <span class="grid size-6 place-items-center" title="Collapse all">
        <ListCollapse class="size-3.5" />
      </span>
    </span>
  </header>

  <ul class="min-h-0 flex-1 overflow-hidden px-2 pt-0.5 pb-3 text-[12.5px]" role="tree">
    {#each TREE as node, i (i)}
      <li
        role="treeitem"
        aria-selected={node.selected ?? false}
        aria-expanded={node.dir ? (node.open ?? false) : undefined}
        class={cn(
          'relative flex h-[26px] items-center gap-1.5 rounded-md pr-2 text-body',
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
        {#if node.agent}
          <span title="Changed by a chat, not reviewed"><Bot class="size-3 text-muted-foreground" /></span>
        {/if}
        {#if node.git}
          <span class="w-3 text-center text-[11px] font-medium text-muted-foreground">{node.git}</span>
        {/if}
      </li>
    {/each}
  </ul>

  <AccountMenu />
</aside>
