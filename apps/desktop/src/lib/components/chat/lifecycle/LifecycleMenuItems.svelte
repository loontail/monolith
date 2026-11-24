<script lang="ts">
  // The lifecycle actions of a chat as menu items (W3-08; lib/chat/lifecycleMenu.ts): the
  // chat menu's and the sidebar row's ⋯ menu. Each runs only on the user's pick.
  import Archive from '@lucide/svelte/icons/archive';
  import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
  import Copy from '@lucide/svelte/icons/copy';
  import FileDown from '@lucide/svelte/icons/file-down';
  import FoldVertical from '@lucide/svelte/icons/fold-vertical';
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import ScrollText from '@lucide/svelte/icons/scroll-text';
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import type { Component } from 'svelte';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import type { LifecycleAction, LifecycleActionId } from '$lib/chat/lifecycleMenu';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    actions,
    onRun,
    separatorFirst = false,
  }: {
    actions: LifecycleAction[];
    onRun: (id: LifecycleActionId) => void;
    /** A separator before the first group (after the menu's other items). */
    separatorFirst?: boolean;
  } = $props();
  const t = i18n.t;

  const ICONS: Record<LifecycleActionId, Component<{ class?: string }>> = {
    compact: FoldVertical,
    recap: ScrollText,
    copyId: Copy,
    openFolder: FolderOpen,
    export: FileDown,
    archive: Archive,
    unarchive: ArchiveRestore,
    delete: Trash2,
  };
</script>

{#each actions as action, i (action.id)}
  {#if (i === 0 && separatorFirst) || (i > 0 && actions[i - 1]?.group !== action.group)}
    <DropdownMenu.Separator />
  {/if}
  {@const Icon = ICONS[action.id]}
  <DropdownMenu.Item
    class="h-auto items-start py-2"
    variant={action.group === 'danger' ? 'destructive' : 'default'}
    disabled={action.disabled}
    data-lifecycle={action.id}
    onSelect={() => onRun(action.id)}
  >
    <Icon />
    <span class="flex min-w-0 flex-col">
      <span>{t(action.label)}</span>
      {#if action.hint}
        <span class="text-[11.5px] leading-4 text-muted-foreground">{t(action.hint)}</span>
      {/if}
    </span>
  </DropdownMenu.Item>
{/each}
