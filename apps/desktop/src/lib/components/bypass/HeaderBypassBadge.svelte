<script lang="ts">
  // A bypass chat in the chat header (W3-03; header badge slot): the Bypass mark while the
  // chat is opted in and in Bypass permissions. Reads only.
  import { isBypassChat } from '$lib/bypass/model';
  import { liveBypass } from '$lib/stores/bypass.svelte';
  import type { HeaderProps } from '../chat/header/slots';
  import BypassBadge from './BypassBadge.svelte';

  let { chat, session, compact = false }: HeaderProps = $props();
  let on = $derived(isBypassChat(chat, liveBypass(session)));
</script>

{#if on}<BypassBadge iconOnly={compact} />{/if}
