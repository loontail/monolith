<script lang="ts">
  // The part of a panel that scrolls alone, under a part that stays (the model menu's models over its
  // effort; a list's rows in a popover). It takes the panel's padding into its box, so a line in it
  // still runs from the panel's one edge to the other and its scroll bar stands at the panel's edge.
  import type { Snippet } from 'svelte';
  import { menuScroll } from './look';

  let { children }: { children: Snippet } = $props();
</script>

<div class={menuScroll} data-menu-scroll>{@render children()}</div>
