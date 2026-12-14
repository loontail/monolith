<script lang="ts">
  // Does `then` once, `ms` after it is drawn: what the user would do a moment after the page opened.
  import { untrack } from 'svelte';

  let { ms, then }: { ms: number; then: () => void } = $props();

  $effect(() => {
    const timer = setTimeout(
      untrack(() => then),
      untrack(() => ms),
    );
    return () => clearTimeout(timer);
  });
</script>
