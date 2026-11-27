<script lang="ts">
  // The first tab's view: the open chat under its header. One view per chat: another one starts its
  // scroll and composer fresh; while another tab shows it stays mounted. `data-chat-view` names the
  // chat a column is for, so the keys never go into the one that is on its way out (focus.ts).
  import { app, sessions } from '$lib/stores';
  import ChatHeader from '../../chat/header/ChatHeader.svelte';
  import ChatView from '../../ChatView.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
</script>

{#if chat}
  {#key chat.session.id}
    <div class="flex h-full min-h-0 flex-col" data-chat-view={chat.session.id}>
      <ChatHeader {chat} session={sessions.get(chat.session.id)} {visible} />
      <div class="min-h-0 flex-1">
        <ChatView {chat} {visible} />
      </div>
    </div>
  {/key}
{/if}
