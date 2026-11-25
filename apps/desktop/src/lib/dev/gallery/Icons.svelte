<script lang="ts">
  // DEV ONLY: every icon, ours first.
  import type { Component } from 'svelte';
  import * as icons from '$lib/components/ui/icons';

  const all = Object.entries(icons).filter(([name]) => name !== 'RawIcon') as [
    string,
    Component<{ size?: number; class?: string }>,
  ][];
  const ours = new Set([
    'BottomPanel',
    'Branch',
    'Git',
    'PanelAgents',
    'PanelChanges',
    'PanelContext',
    'PanelFiles',
    'Pop',
    'SideBar',
    'Sliders',
    'SplitView',
    'Stop',
    'WindowMax',
    'WindowMin',
  ]);
  const ordered = [...all.filter(([name]) => ours.has(name)), ...all.filter(([name]) => !ours.has(name))];
</script>

<div class="flex flex-wrap gap-3 text-muted">
  {#each ordered as [name, Icon] (name)}
    <span class="grid size-5 place-items-center" class:text-fg={ours.has(name)} data-icon={name}>
      <Icon size={18} />
    </span>
  {/each}
</div>
