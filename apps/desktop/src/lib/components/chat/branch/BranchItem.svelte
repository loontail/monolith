<script lang="ts">
  // The chat menu's "Branch chat" (W3-12; one line in the header menu item list, so the
  // layout can move it): a new chat of this same account goes on from here, and this one stays
  // as it is. It opens the dialog; nothing runs before the dialog's button. It names no
  // account and looks the same in every state of the chat (C5).
  import GitFork from '@lucide/svelte/icons/git-fork';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { branchMenuItem } from '$lib/chat/lineage';
  import { i18n } from '$lib/i18n/index.svelte';
  import { chatActions, sessions } from '$lib/stores';
  import type { HeaderMenuProps } from '../header/slots';

  let { chat, session }: HeaderMenuProps = $props();
  const t = i18n.t;
  let item = $derived(
    branchMenuItem(
      session
        ? {
            working: session.working,
            busy: session.sending || !!session.pending,
            starting: session.state === 'starting',
          }
        : null,
      sessions.available,
    ),
  );
</script>

<DropdownMenu.Separator />
<DropdownMenu.Item
  class="h-auto items-start py-2"
  disabled={item.disabled}
  data-branch-chat={chat.session.id}
  onSelect={() => chatActions.askBranch(chat.session.id)}
>
  <GitFork />
  <span class="flex min-w-0 flex-col">
    <span>{t('branch.item')}</span>
    <span class="text-[11.5px] leading-4 text-muted-foreground">{t(item.hint)}</span>
  </span>
</DropdownMenu.Item>
