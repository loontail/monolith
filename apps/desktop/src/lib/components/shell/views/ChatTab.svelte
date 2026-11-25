<script lang="ts">
  // The first tab's view: the open chat under its header. One view per chat: another one starts its
  // scroll and composer fresh; while another tab shows it stays mounted.
  import { app, sessions } from '$lib/stores';
  import ChatHeader from '../../chat/header/ChatHeader.svelte';
  import ChatView from '../../ChatView.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
</script>

{#if chat}
  {#key chat.session.id}
    <div class="flex h-full min-h-0 flex-col">
      <ChatHeader {chat} session={sessions.get(chat.session.id)} {visible} />
      <div class="min-h-0 flex-1">
        <ChatView {chat} {visible} />
      </div>
    </div>
  {/key}
{/if}
