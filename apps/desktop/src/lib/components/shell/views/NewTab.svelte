<script lang="ts">
  // New chat: the composer, whose draft lives in its store (it is there again when the tab
  // comes back). The page is made a frame after its tab comes (`afterPaint`): the click that brought
  // it is on screen first, the press and the tab it chose, however long the page takes to make.
  import { afterPaint } from '$lib/afterPaint';
  import NewChat from '../../NewChat.svelte';
  import type { TabViewProps } from '../registry';

  let { visible }: TabViewProps = $props();

  let made = $state(false);
  $effect(() => {
    if (!visible) {
      made = false;
      return;
    }
    return afterPaint(() => (made = true));
  });
</script>

{#if visible && made}
  <NewChat />
{/if}
