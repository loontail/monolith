<script lang="ts">
  // The icon of a tool row: its kind, a spinner while it runs, a red mark when it failed.
  import Bot from '@lucide/svelte/icons/bot';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import FileText from '@lucide/svelte/icons/file-text';
  import Globe from '@lucide/svelte/icons/globe';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Plug from '@lucide/svelte/icons/plug';
  import Search from '@lucide/svelte/icons/search';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Telescope from '@lucide/svelte/icons/telescope';
  import Wrench from '@lucide/svelte/icons/wrench';
  import type { Component } from 'svelte';
  import type { ToolKind } from '$lib/chat/events';
  import type { ToolPhase } from '$lib/chat/tools';

  let { kind, phase }: { kind: ToolKind | 'group'; phase: ToolPhase } = $props();

  const icons: Record<ToolKind | 'group', Component<{ class?: string }>> = {
    read: FileText,
    edit: FilePen,
    write: FilePlus,
    bash: SquareTerminal,
    search: Search,
    web: Globe,
    task: Bot,
    todo: ListTodo,
    plan: ListTodo,
    question: ListTodo,
    mcp: Plug,
    other: Wrench,
    group: Telescope,
  };
  const Icon = $derived(icons[kind]);
</script>

<span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
  {#if phase === 'running'}
    <LoaderCircle class="size-[15px] animate-spin text-muted-foreground" />
  {:else if phase === 'failed'}
    <CircleX class="size-[15px] text-state-error" strokeWidth={2.25} />
  {:else}
    <Icon class="size-[15px] text-muted-foreground" />
  {/if}
</span>
