<script lang="ts">
  // The first tab's view: the open chat, its island with its own head at the top (no title, its tab's
  // is the chat's one: its account, its worktree's branch and its menu, ChatHead), the transcript
  // under it, closed by a line at the head's foot while it is scrolled (the view is a pane). One view
  // per chat: another one starts its scroll and composer fresh; while another tab shows it stays
  // mounted. Another chat picked leaves the one that shows until its events are read (ShownChat),
  // then shows it whole; meanwhile it is inert, so nothing typed or clicked goes to a chat the user
  // has left. `data-chat-view` names the chat a column is for, so the keys never go into the one that
  // is on its way out (focus.ts).
  import { Steady } from '$lib/components/ui';
  import { app } from '$lib/stores';
  import ChatHead from '../../chat/header/ChatHead.svelte';
  import { ShownChat } from '../../chat/shown.svelte';
  import ChatView from '../../ChatView.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  const shown = new ShownChat(() => (tab.chatId ? (app.chat(tab.chatId) ?? null) : null));
</script>

<Steady of={shown} class="h-full" data-chat-tab>
  {#snippet children({ chat })}
    {#if chat}
      {#key chat.session.id}
        <div
          class="relative flex h-full min-h-0 flex-col"
          data-chat-view={chat.session.id}
          data-pane
          inert={shown.pending || undefined}
        >
          <!-- Over the transcript, which runs to the island's top under it (a glass head). -->
          <ChatHead {chat} over />
          <div class="min-h-0 flex-1">
            <ChatView {chat} {visible} />
          </div>
        </div>
      {/key}
    {/if}
  {/snippet}
</Steady>
