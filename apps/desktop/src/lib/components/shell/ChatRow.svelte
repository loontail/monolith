<script lang="ts">
  // A chat under its project in the side bar: its mark, its title and its account; a fork stands
  // under the chat it continues, deeper and with the fork's sign. A click opens it to write in, as
  // Search does: its composer, or the card in its place, takes the keys. Everything else that can be
  // done with it is in its own header's menu.
  import { AccountAvatar, NavRow, StateMark } from '$lib/components/ui';
  import { GitFork } from '$lib/components/ui/icons';
  import { accountLetter } from '$lib/accounts/names';
  import { chatMark, markName } from '$lib/attention/marks';
  import { forkParent } from '$lib/chats';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import { accounts, layout, sessions, ui } from '$lib/stores';
  import { handInto } from './focus';
  import { chatTitle } from './registry';
  import { chatRow } from './side';

  /** Each level of forks goes this much deeper, px; the side bar stays readable past two. */
  const STEP_PX = 14;
  const MAX_DEPTH = 2;

  let { item, stop, depth = 0 }: { item: SessionListItem; stop: boolean; depth?: number } = $props();
  const t = i18n.t;

  let id = $derived(item.session.id);
  let mark = $derived(chatMark(item, sessions.get(id), ui.unseen.has(id)));
  let title = $derived(chatTitle(item));
  let fork = $derived(forkParent(item) !== null);

  function open(): void {
    ui.openChat(id, item.session.projectId);
    // Beside a page the page keeps its tab and the keys.
    if (layout.active.kind === 'chat') handInto(layout.active.id);
  }
</script>

<NavRow
  label={title}
  indent={30 + STEP_PX * Math.min(depth, MAX_DEPTH)}
  selected={layout.chatOnScreen === id}
  tabindex={stop ? 0 : -1}
  onclick={open}
  data-side-row={chatRow(id)}
  data-chat-row={id}
  data-chat-fork={fork || undefined}
  data-measure="side-row"
>
  {#snippet leading()}
    <span class="flex items-center gap-1.5">
      <StateMark state={mark ?? 'none'} label={mark ? t(markName(mark, item)) : undefined} class="w-3" />
      {#if fork}<GitFork size={13} class="shrink-0 text-faint" aria-hidden="true" />{/if}
    </span>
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
