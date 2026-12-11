<script lang="ts">
  // What says that something is on its way, once it takes longer than a blink: the same moment
  // LoadingState waits, so that no wait shows sooner in Settings than elsewhere.
  import { onMount, type Snippet } from 'svelte';
  import { LATE_MS } from '@monolith/design-system';

  let { children }: { children: Snippet } = $props();

  let late = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (late = true), LATE_MS);
    return () => clearTimeout(timer);
  });
</script>

{#if late}{@render children()}{/if}
