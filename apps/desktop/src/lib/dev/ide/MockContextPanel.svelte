<script lang="ts">
  // DEV ONLY (W3-13 phase A2, docs/design/ide-layout.md §5). The right context panel: two
  // stacked sections, each with its own slim tabs and each foldable to its 32 px header.
  // "Chat" holds what belongs to the current chat (Activity, Changes, Todos, Usage; Folders
  // and Extensions when they have something); the project section, named after the project,
  // holds Files, Git and Search. The divider between them and the panel's left edge resize.
  // The chat views are the real ones (PANEL_TAB_VIEWS); Files and Git are static pictures.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Ellipsis from '@lucide/svelte/icons/ellipsis';
  import { PANEL_TAB_VIEWS } from '$lib/components/chat/panel/tabs';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import { REPOS } from './fixtures';
  import LineTabs from './LineTabs.svelte';
  import MockFiles from './MockFiles.svelte';
  import MockGitPanel from './MockGitPanel.svelte';
  import type { IdeScene } from './scene.svelte';

  let {
    scene,
    session,
    cwd,
    project,
  }: { scene: IdeScene; session: LiveSession | undefined; cwd: string | null; project: string } = $props();

  let edits = $derived(
    new Set(
      (session?.timeline.edits ?? []).map((tool) => {
        const input = tool.input as Record<string, unknown> | null;
        return typeof input?.file_path === 'string' ? input.file_path : tool.name;
      }),
    ).size,
  );
  // The registry's order (PANEL_TABS since W3-01a): Activity first.
  let chatTabs = $derived([
    { id: 'activity', label: 'Activity' },
    { id: 'changes', label: 'Changes', count: edits },
    { id: 'todos', label: 'Todos' },
    { id: 'usage', label: 'Usage' },
  ]);
  const changed = REPOS.reduce((n, r) => n + r.changes.length, 0);
  const projectTabs = [
    { id: 'files', label: 'Files' },
    { id: 'git', label: 'Git', count: changed },
    { id: 'search', label: 'Search' },
  ];
  let ChatViewComponent = $derived(scene.chatView ? PANEL_TAB_VIEWS[scene.chatView] : null);
  let both = $derived(scene.chatView !== null && scene.projectView !== null);
</script>

{#snippet header(
  label: string,
  items: { id: string; label: string; count?: number }[],
  active: string | null,
)}
  <div class="flex h-8 shrink-0 items-center gap-2 pr-1.5 pl-2.5">
    {#if active}
      <ChevronDown class="size-3 shrink-0 text-faint" />
    {:else}
      <ChevronRight class="size-3 shrink-0 text-faint" />
    {/if}
    <span class="eyebrow max-w-[96px] shrink-0 truncate text-faint">{label}</span>
    <div class="ml-1 h-full min-w-0 flex-1">
      <LineTabs {items} {active} />
    </div>
    <span class="grid size-6 shrink-0 place-items-center text-faint" title="More views">
      <Ellipsis class="size-[13px]" />
    </span>
  </div>
{/snippet}

<aside aria-label="Context" class="flex h-full w-[340px] shrink-0 flex-col bg-sidebar max-[1279px]:w-[300px]">
  <section
    aria-label="This chat"
    class={cn('flex min-h-0 flex-col', !scene.chatView && 'shrink-0', !both && scene.chatView && 'flex-1')}
    style:height={both ? `${(scene.chatShare ?? 0.35) * 100}%` : undefined}
  >
    <!-- A narrow panel moves the tabs that do not fit into the section's ⋯ menu. -->
    {@render header('Chat', scene.panel === 'overlay' ? chatTabs.slice(0, 3) : chatTabs, scene.chatView)}
    {#if ChatViewComponent}
      <div class="flex min-h-0 flex-1 flex-col border-t border-border">
        <ChatViewComponent {session} {cwd} />
      </div>
    {/if}
  </section>

  <section
    aria-label="Project {project}"
    class={cn('flex min-h-0 flex-col border-t border-border', scene.projectView ? 'flex-1' : 'shrink-0')}
  >
    {@render header(project, projectTabs, scene.projectView)}
    {#if scene.projectView === 'files'}
      <div class="flex min-h-0 flex-1 flex-col border-t border-border"><MockFiles /></div>
    {:else if scene.projectView === 'git'}
      <div class="flex min-h-0 flex-1 flex-col border-t border-border"><MockGitPanel /></div>
    {/if}
  </section>
  {#if !scene.projectView && !scene.chatView}
    <div class="flex-1"></div>
  {/if}
</aside>
