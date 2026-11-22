<script lang="ts">
  // The one right panel of an open chat (R5): tabs instead of the old stacked dock panes.
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import FolderTree from '@lucide/svelte/icons/folder-tree';
  import Gauge from '@lucide/svelte/icons/gauge';
  import ListChecks from '@lucide/svelte/icons/list-checks';
  import Workflow from '@lucide/svelte/icons/workflow';
  import type { Component } from 'svelte';
  import * as Tabs from '$lib/components/ui/tabs/index.js';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { ui } from '$lib/stores';
  import { PANEL_TABS, type PanelTab } from '$lib/stores/ui.svelte';

  const t = i18n.t;
  const tab: Record<PanelTab, { label: MessageKey; empty: MessageKey; icon: Component<{ class?: string }> }> =
    {
      changes: { label: 'panel.changes', empty: 'panel.changes.empty', icon: FileDiff },
      files: { label: 'panel.files', empty: 'panel.files.empty', icon: FolderTree },
      plan: { label: 'panel.plan', empty: 'panel.plan.empty', icon: ListChecks },
      tasks: { label: 'panel.tasks', empty: 'panel.tasks.empty', icon: Workflow },
      usage: { label: 'panel.usage', empty: 'panel.usage.empty', icon: Gauge },
    };
</script>

<aside
  aria-label={t('panel.label')}
  class="flex w-[340px] shrink-0 flex-col border-l border-border bg-sidebar max-[1100px]:w-[280px]"
>
  <Tabs.Root bind:value={ui.panelTab} class="flex min-h-0 flex-1 flex-col">
    <div class="flex h-14 shrink-0 items-center border-b border-border px-2.5">
      <Tabs.List class="gap-0.5 overflow-x-auto [scrollbar-width:none]">
        {#each PANEL_TABS as name (name)}
          <Tabs.Trigger value={name}>{t(tab[name].label)}</Tabs.Trigger>
        {/each}
      </Tabs.List>
    </div>
    {#each PANEL_TABS as name (name)}
      {@const Icon = tab[name].icon}
      <Tabs.Content
        value={name}
        class="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 px-8 text-center"
      >
        <span class="grid size-10 place-items-center rounded-full border border-border bg-hover">
          <Icon class="size-[18px] text-muted-foreground" />
        </span>
        <p class="max-w-60 text-[13px] leading-5 text-muted-foreground">{t(tab[name].empty)}</p>
      </Tabs.Content>
    {/each}
  </Tabs.Root>
</aside>
