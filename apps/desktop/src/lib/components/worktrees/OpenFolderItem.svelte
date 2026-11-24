<script lang="ts">
  // The chat menu's "Open folder" for a worktree chat (W2-11): Explorer on the worktree, on
  // this click only.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import type { HeaderMenuProps } from '../chat/header/slots';

  let { chat }: HeaderMenuProps = $props();
  const t = i18n.t;
  let worktree = $derived(worktrees.get(chat.session.worktreeId ?? null));
</script>

{#if worktree}
  <DropdownMenu.Item
    class="h-auto items-start py-2"
    disabled={!!worktree.removedAt}
    onSelect={() => worktree && void worktrees.openFolder(worktree.id)}
  >
    <FolderOpen />
    <span class="flex min-w-0 flex-col">
      <span>{t('worktree.openFolder')}</span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">{t('worktree.openFolderHint')}</span>
    </span>
  </DropdownMenu.Item>
{/if}
