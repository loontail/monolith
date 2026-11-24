<script lang="ts">
  // The icon of a tool row: its kind, a spinner while it runs, a red mark when it failed;
  // a calm hand while a card asks about it (E8), a shield when the CLI denied it without
  // asking, a pen while its input still streams (E3).
  import Bell from '@lucide/svelte/icons/bell';
  import Bot from '@lucide/svelte/icons/bot';
  import CircleSlash from '@lucide/svelte/icons/circle-slash';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import ClipboardList from '@lucide/svelte/icons/clipboard-list';
  import Clock from '@lucide/svelte/icons/clock';
  import FilePen from '@lucide/svelte/icons/file-pen';
  import FilePlus from '@lucide/svelte/icons/file-plus';
  import FileText from '@lucide/svelte/icons/file-text';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import Globe from '@lucide/svelte/icons/globe';
  import Hand from '@lucide/svelte/icons/hand';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import ListTodo from '@lucide/svelte/icons/list-todo';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import PenLine from '@lucide/svelte/icons/pen-line';
  import Plug from '@lucide/svelte/icons/plug';
  import Search from '@lucide/svelte/icons/search';
  import Send from '@lucide/svelte/icons/send';
  import ShieldX from '@lucide/svelte/icons/shield-x';
  import Sparkles from '@lucide/svelte/icons/sparkles';
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import Telescope from '@lucide/svelte/icons/telescope';
  import Users from '@lucide/svelte/icons/users';
  import Workflow from '@lucide/svelte/icons/workflow';
  import Wrench from '@lucide/svelte/icons/wrench';
  import type { Component } from 'svelte';
  import type { ToolKind } from '$lib/chat/events';
  import type { ToolStatus } from '$lib/chat/tools';

  let { kind, phase }: { kind: ToolKind | 'group' | 'edits'; phase: ToolStatus } = $props();

  const icons: Record<ToolKind | 'group' | 'edits', Component<{ class?: string }>> = {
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
    workflow: Workflow,
    skill: Sparkles,
    message: Send,
    schedule: Clock,
    worktree: GitBranch,
    agents: Users,
    notify: Bell,
    findings: ClipboardList,
    checklist: ListChecks,
    other: Wrench,
    group: Telescope,
    edits: FilePen,
  };
  const Icon = $derived(icons[kind] ?? Wrench);
</script>

<span class="grid size-4 shrink-0 place-items-center" aria-hidden="true">
  {#if phase === 'running'}
    <LoaderCircle class="size-[15px] animate-spin text-muted-foreground" />
  {:else if phase === 'writing'}
    <PenLine class="size-[15px] animate-pulse text-muted-foreground" />
  {:else if phase === 'waiting'}
    <Hand class="size-[15px] text-state-attention" />
  {:else if phase === 'denied'}
    <ShieldX class="size-[15px] text-muted-foreground" />
  {:else if phase === 'stopped'}
    <CircleSlash class="size-[15px] text-faint" />
  {:else if phase === 'failed'}
    <CircleX class="size-[15px] text-state-error" strokeWidth={2.25} />
  {:else}
    <Icon class="size-[15px] text-muted-foreground" />
  {/if}
</span>
