<script lang="ts">
  // A card at its place in the stream (brief 8.4): the full card while it is open, one line
  // once it was answered or closed. The Inbox focuses it.
  import InteractionCard from '$lib/components/cards/InteractionCard.svelte';
  import { sessions } from '$lib/stores';

  let { requestId }: { requestId: string } = $props();
  let entry = $derived(sessions.card(requestId));
</script>

{#if entry}
  <InteractionCard {entry} focus={sessions.focusRequest === requestId} />
{/if}
