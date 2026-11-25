<script lang="ts">
  // The first tab's view: the open chat. One view per chat: another one starts its scroll and
  // composer fresh (CU-11); while another tab shows it stays mounted.
  import { app } from '$lib/stores';
  import ChatView from '../../ChatView.svelte';
  import type { TabViewProps } from '../registry';

  let { tab, visible }: TabViewProps = $props();
  let chat = $derived(tab.chatId ? app.chat(tab.chatId) : undefined);
</script>

{#if chat}
  {#key chat.session.id}
    <ChatView {chat} {visible} />
  {/key}
{/if}
