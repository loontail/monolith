<script lang="ts">
  // The chat menu's "Continue in a terminal…" (brief 5.5, profiles.md 3.3): opens a dialog
  // with the command that resumes this chat in the user's own terminal. Nothing is copied
  // or run before the user sees the command.
  import SquareTerminal from '@lucide/svelte/icons/square-terminal';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { accounts } from '$lib/stores';
  import type { HeaderMenuProps } from '../chat/header/slots';

  let { chat }: HeaderMenuProps = $props();
  const t = i18n.t;
</script>

{#if chat.session.transport === 'streamJson'}
  <DropdownMenu.Item
    class="h-auto items-start py-2"
    data-terminal-item
    onSelect={() => accounts.openTerminal(chat.session.id)}
  >
    <SquareTerminal />
    <span class="flex min-w-0 flex-col">
      <span>{t('account.terminal.item')}</span>
      <span class="text-[11.5px] leading-4 text-muted-foreground">{t('account.terminal.itemHint')}</span>
    </span>
  </DropdownMenu.Item>
{/if}
