<script lang="ts">
  // The open chat is a bypass chat (W3-03; title-bar badge slot): the Bypass mark next to the
  // other title-bar badges. Reads only.
  import { isBypassChat } from '$lib/bypass/model';
  import { app, layout, sessions } from '$lib/stores';
  import { liveBypass } from '$lib/stores/bypass.svelte';
  import BypassBadge from './BypassBadge.svelte';

  let chat = $derived(layout.chatId && layout.active.kind !== 'new' ? app.chat(layout.chatId) : undefined);
  let on = $derived(!!chat && isBypassChat(chat, liveBypass(sessions.get(chat.session.id))));
</script>

{#if on}<BypassBadge class="mr-1" />{/if}
