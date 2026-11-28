<script lang="ts">
  // The mark of a set's head: the chat's account in the ring of the chat's mark, as the side bar
  // names the account beside the chat; New chat's is the account it would start in, a draft. Without
  // an account the mark or the tab's icon stands in the same room, so the name never moves.
  import { AccountAvatar, AvatarRing, StateMark } from '$lib/components/ui';
  import { accountLetter } from '$lib/accounts/names';
  import type { ChatMark } from '$lib/attention/marks';
  import type { TabRef } from '$lib/layout/strip';
  import { accounts, app, sessions } from '$lib/stores';
  import { TABS } from './registry';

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
    const view = accounts.resolve(sessions.home.pickFor(tab.projectId), tab.projectId, app.sessions);
    if (!view) return null;
    const { profile } = view;
    return { id: profile.id, letter: accountLetter(profile.label), color: profile.color, glyph: view.glyph };
  });
  let Icon = $derived(TABS[tab.kind].icon(tab));
</script>

{#if who}
  <AvatarRing state={tab.kind === 'new' ? 'draft' : (mark ?? 'none')} data-tab-avatar={who.id}>
    <AccountAvatar letter={who.letter} color={who.color} glyph={who.glyph} size={16} />
  </AvatarRing>
{:else}
  <span class="grid size-6 shrink-0 place-items-center">
    {#if mark}<StateMark state={mark} />{:else}<Icon size={16} />{/if}
  </span>
{/if}
