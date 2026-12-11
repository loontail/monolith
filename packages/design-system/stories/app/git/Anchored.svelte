<script lang="ts">
  // What a popover of Git opens beside, for a story: a button that stands where the window has its
  // trigger (a tool of the head, a row), and the popover, given it once it is drawn.
  import type { Snippet } from 'svelte';
  import { Button } from '../../../src';

  let { label, children }: { label: string; children: Snippet<[HTMLElement]> } = $props();

  let anchor = $state<HTMLButtonElement | null>(null);
</script>

<Button bind:ref={anchor} variant="outline" size="sm">{label}</Button>
{#if anchor}{@render children(anchor)}{/if}
