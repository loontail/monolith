<script lang="ts">
  // The chat menu's "Remove worktree…" (W2-11): opens the removal dialog, which runs the
  // BG-56 checks first. Not offered for a worktree that is gone already.
  import Trash2 from '@lucide/svelte/icons/trash-2';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { worktrees } from '$lib/stores';
  import type { HeaderMenuProps } from '../chat/header/slots';

  let { chat }: HeaderMenuProps = $props();
  const t = i18n.t;
  let worktree = $derived(worktrees.get(chat.session.worktreeId ?? null));
</script>

{#if worktree && !worktree.removedAt}
  <DropdownMenu.Item
    class="h-auto items-start py-2"
    onSelect={() => worktree && void worktrees.openRemoval({ worktreeId: worktree.id })}
  >
    <Trash2 />
    <span class="flex min-w-0 flex-col">
      <span>{t('worktree.remove')}</span>
      <span class="text-caption leading-4 text-muted">{t('worktree.removeHint')}</span>
    </span>
  </DropdownMenu.Item>
{/if}
