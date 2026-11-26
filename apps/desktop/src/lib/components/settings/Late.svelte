<script lang="ts">
  // What says that something is on its way, once it takes longer than a blink.
  import { onMount, type Snippet } from 'svelte';

  let { ms = 150, children }: { ms?: number; children: Snippet } = $props();

  let late = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (late = true), ms);
    return () => clearTimeout(timer);
  });
</script>

{#if late}{@render children()}{/if}
