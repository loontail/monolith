<script lang="ts">
  // DEV ONLY (W3-13 phase A). The sidebar's view switch: a segmented header at the top of
  // the existing sidebar, in the same tab look as the right panel (no separate icon rail).
  // Phase B builds it over SIDEBAR_VIEWS; W4-11 adds Run as a fifth segment.
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import type { SidebarView } from './scene.svelte';

  let { view }: { view: SidebarView } = $props();

  const VIEWS: readonly { id: SidebarView; label: string; keys: string }[] = [
    { id: 'chats', label: 'Chats', keys: 'Ctrl+Shift+A' },
    { id: 'files', label: 'Files', keys: 'Ctrl+Shift+E' },
    { id: 'search', label: 'Search', keys: 'Ctrl+Shift+F' },
    { id: 'git', label: 'Git', keys: 'Ctrl+Shift+G' },
  ];
</script>

<div class="flex h-10 w-[var(--sidebar-w)] shrink-0 items-center border-r border-border bg-sidebar px-2">
  <Tabs.Root value={view} class="w-full">
    <Tabs.List class="grid w-full grid-cols-4 gap-0.5" aria-label="Sidebar views">
      {#each VIEWS as v (v.id)}
        <Tabs.Trigger value={v.id} title="{v.label} ({v.keys})">{v.label}</Tabs.Trigger>
      {/each}
    </Tabs.List>
  </Tabs.Root>
</div>
