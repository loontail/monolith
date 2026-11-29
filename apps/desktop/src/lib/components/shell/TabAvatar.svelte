<script lang="ts">
  // The mark of the head chat: its account in the ring of its status, as the side bar's tile has it
  // (`TILE_STATUS`: a new result is amber there too, so one chat never shows two colours; the tab's
  // name says which it is). Without its chat in the list yet, the chat's icon stands in the same room.
  import { AccountAvatar, AvatarRing } from '$lib/components/ui';
  import { MessageSquare } from '$lib/components/ui/icons';
  import { accountLetter } from '$lib/accounts/names';
  import type { ChatMark } from '$lib/attention/marks';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts } from '$lib/stores';
  import { TILE_STATUS } from './side';

  let { chat, mark }: { chat: SessionListItem | undefined; mark: ChatMark | null } = $props();
</script>

{#if chat}
  {@const id = chat.session.profileId}
  <AvatarRing state={mark ? TILE_STATUS[mark] : 'none'} data-tab-avatar={id}>
    <AccountAvatar
      letter={accountLetter(chat.profileLabel)}
      color={chat.profileColor}
      glyph={accounts.view(id)?.glyph ?? null}
      size={16}
    />
  </AvatarRing>
{:else}
  <span class="grid size-6 shrink-0 place-items-center"><MessageSquare size={16} /></span>
{/if}
