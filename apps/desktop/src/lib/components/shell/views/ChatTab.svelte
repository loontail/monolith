<script lang="ts">
  // The first tab's view: the open chat, its island with its own head at the top (no title, its tab's
  // is the chat's one: its account, its worktree's branch and its menu, ChatHead), the transcript
  // under it, closed by a line at the head's foot while it is scrolled (the view is a pane). One view
  // per chat: another one starts its scroll and composer fresh; while another tab shows it stays
  // mounted. The head is the asked chat's at once, as the tab's title is. Another chat picked leaves
  // the one that shows until its events are read (ShownChat), then shows it whole; meanwhile it is
  // inert, so nothing typed or clicked goes to a chat the user has left, and past `FADE_MS` it fades
  // back, so it is not taken for the chat the tab and the head name. Where no chat was on screen (none
  // yet, or the one kept behind New chat) the view waits, its spinner after its moment, and the chat
  // comes whole. `data-chat-view` names the chat a column is for, so the keys never go into the one
  // that is on its way out (focus.ts).
  import { Steady, type SteadyOf } from '$lib/components/ui';
  import type { SessionListItem } from '$lib/ipc/client';
  import { app } from '$lib/stores';
  import ChatHead from '../../chat/header/ChatHead.svelte';
  import { ShownChat } from '../../chat/shown.svelte';
  import ChatView from '../../ChatView.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  let asked = $derived(tab.chatId ? (app.chat(tab.chatId) ?? null) : null);
  const shown = new ShownChat(() => asked, { visible: () => visible });
  /** What the view shows: no chat that reads in sight, but the view's wait until it comes whole. */
  const steady: SteadyOf<{ chat: SessionListItem | null }> = {
    get value() {
      return shown.fresh ? undefined : shown.value;
    },
    get pending() {
      return shown.pending || shown.fresh;
    },
  };

  /** How long a chat stands in for another before it fades back, ms: a quick swap shows nothing. */
  const FADE_MS = 120;
  /** A chat stands in for the asked one (what its view or its list item does meanwhile aside). */
  let holding = $derived(shown.pending);
  let faded = $state(false);
  $effect(() => {
    faded = false;
    if (!holding) return;
    const timer = setTimeout(() => (faded = true), FADE_MS);
    return () => clearTimeout(timer);
  });
</script>

<div class="relative flex h-full min-h-0 flex-col" data-pane>
  {#if asked}
    {#key asked.session.id}
      <!-- Over the transcript, which runs to the island's top under it (a glass head). -->
      <ChatHead chat={asked} over />
    {/key}
  {/if}
  <Steady of={steady} class="h-full" data-chat-tab>
    {#snippet children({ chat })}
      {#if chat}
        {#key chat.session.id}
          <!-- One that stands in for another takes no key, not even the window's (`visible`). -->
          <div
            class={['h-full min-h-0', { faded }]}
            data-chat-view={chat.session.id}
            data-chat-held={holding || undefined}
            inert={holding || undefined}
          >
            <ChatView {chat} visible={visible && !holding} />
          </div>
        {/key}
      {/if}
    {/snippet}
  </Steady>
</div>

<style>
  .faded {
    opacity: 0.6;
    transition: opacity 150ms var(--ease);
  }
</style>
