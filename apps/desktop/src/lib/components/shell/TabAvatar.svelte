<script lang="ts">
  // The mark of a set's head: the chat's account in the ring of its status, as the side bar's tile
  // has it (`TILE_STATUS`: a new result is amber there too, so one chat never shows two colours; the
  // tab's name says which it is); New chat's is the account it would start in, a draft. Without an
  // account the status or the tab's icon stands in the same room, so the name never moves.
  import { AccountAvatar, AvatarRing, StateMark } from '$lib/components/ui';
  import { draftAccount } from '$lib/accounts/draft';
  import { accountLetter } from '$lib/accounts/names';
  import type { ChatMark } from '$lib/attention/marks';
  import type { TabRef } from '$lib/layout/strip';
  import { accounts, app } from '$lib/stores';
  import { TABS } from './registry';
  import { TILE_STATUS } from './side';

  let { tab, mark }: { tab: TabRef; mark: ChatMark | null } = $props();

  interface Who {
    id: string;
    letter: string;
    color: string;
    glyph: string | null;
  }

  let who = $derived.by((): Who | null => {
    if (tab.kind === 'chat') {
      const chat = tab.chatId ? app.chat(tab.chatId) : undefined;
      if (!chat) return null;
      const id = chat.session.profileId;
      return {
        id,
        letter: accountLetter(chat.profileLabel),
        color: chat.profileColor,
        glyph: accounts.view(id)?.glyph ?? null,
      };
    }
    if (tab.kind !== 'new') return null;
    const view = draftAccount(tab.projectId);
    if (!view) return null;
    const { profile } = view;
    return { id: profile.id, letter: accountLetter(profile.label), color: profile.color, glyph: view.glyph };
  });
  let Icon = $derived(TABS[tab.kind].icon(tab));
</script>

{#if who}
  <AvatarRing
    state={tab.kind === 'new' ? 'draft' : mark ? TILE_STATUS[mark] : 'none'}
    data-tab-avatar={who.id}
  >
    <AccountAvatar letter={who.letter} color={who.color} glyph={who.glyph} size={16} />
  </AvatarRing>
{:else}
  <span class="grid size-6 shrink-0 place-items-center">
    {#if mark}<StateMark state={TILE_STATUS[mark]} />{:else}<Icon size={16} />{/if}
  </span>
{/if}
