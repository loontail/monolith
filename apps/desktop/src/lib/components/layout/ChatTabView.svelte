<script lang="ts">
  // A chat tab's view: the chat it shows (the pinned tab follows the sidebar, a kept tab
  // its own chat) or, with none, the home composer. One view per chat: a switch starts its
  // scroll and composer fresh (CU-11); a tab off screen stays mounted.
  import { app, layout } from '$lib/stores';
  import ChatView from '../ChatView.svelte';
  import Home from '../Home.svelte';
  import type { TabViewProps } from './tab-kinds';

  let { tab, visible }: TabViewProps = $props();
  let chatId = $derived(layout.chatOf(tab));
  let chat = $derived(chatId ? app.chat(chatId) : undefined);
</script>

{#if chat}
  {#key chat.session.id}
    <ChatView {chat} {visible} />
  {/key}
{:else}
  <Home />
{/if}
