<script lang="ts">
  // New chat: the composer, whose draft lives in its store (it is there again when the tab
  // comes back).
  import NewChat from '../../NewChat.svelte';
  import type { TabViewProps } from '../registry';

  let { visible }: TabViewProps = $props();
</script>

{#if visible}
  <NewChat />
{/if}
