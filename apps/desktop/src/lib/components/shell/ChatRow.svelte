<script lang="ts">
  // A chat under its project in the side bar: its mark, its title and its account. A
  // click opens it to write in, as Search does: its composer, or the card in its place, takes the
  // keys. Everything else that can be done with it is in its own header's menu.
  import { AccountAvatar, NavRow, StateMark } from '$lib/components/ui';
  import { accountLetter } from '$lib/accounts/names';
  import { chatMark, markName } from '$lib/attention/marks';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, layout, sessions, ui } from '$lib/stores';
  import { handInto } from './focus';
  import { chatTitle } from './registry';
  import { chatRow } from './side';

  let { item, stop }: { item: SessionListItem; stop: boolean } = $props();
  const t = i18n.t;

  let id = $derived(item.session.id);
  let mark = $derived(chatMark(item, sessions.get(id), ui.unseen.has(id)));
  let title = $derived(chatTitle(item));

  function open(): void {
    ui.openChat(id, item.session.projectId);
    // Beside a page the page keeps its tab and the keys.
    if (layout.active.kind === 'chat') handInto(layout.active.id);
  }
</script>

<NavRow
  label={title}
  indent={30}
  selected={layout.chatOnScreen === id}
  tabindex={stop ? 0 : -1}
  onclick={open}
  data-side-row={chatRow(id)}
  data-chat-row={id}
  data-measure="side-row"
>
  {#snippet leading()}
    <StateMark state={mark ?? 'none'} label={mark ? t(markName(mark, item)) : undefined} class="w-3" />
  {/snippet}
  {#snippet trailing()}
    <AccountAvatar
      letter={accountLetter(item.profileLabel)}
      color={item.profileColor}
      glyph={accounts.view(item.session.profileId)?.glyph}
      size={16}
      label={item.profileLabel}
      data-account-avatar={item.session.profileId}
    />
  {/snippet}
</NavRow>
